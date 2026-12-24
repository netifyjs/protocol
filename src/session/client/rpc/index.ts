import { ByteBuf, DecoderError } from '@netifyjs/netify'

import {
  ControlPackets,
  type RpcReply,
  RpcRequest,
} from '../../../control/index.ts'
import { Rpc, type AskOptions } from '../../rpc/terms/index.ts'
import type { Session } from '../session/index.ts'

/**
 * Pending RPC request callbacks waiting on a reply
 */
export type PendingCall = {
  /**
   * Resolves the caller with the decoded reply packet
   * @param value decoded reply packet
   */
  readonly resolve: (value: unknown) => void

  /**
   * Rejects the caller with an error
   * @param error why the request failed
   */
  readonly reject: (error: Error) => void

  /**
   * Monotonic expiry timestamp in ms
   */
  readonly deadline: number

  /**
   * Caller abort signal, or null
   */
  readonly signal: AbortSignal | null

  /**
   * Bound abort listener attached to signal, or null
   */
  readonly onAbort: (() => void) | null
}

/**
 * Tracks in-flight RPC requests, replies and timeout sweeping for a session
 * @class
 */
export class SessionRpc {
  /**
   * Reusable byte buffer for synchronous RPC reply decoding
   */
  private static readonly buffer: ByteBuf = ByteBuf.wrap(new Uint8Array(0))

  /**
   * Last allocated RPC request id
   */
  private nextId: number

  /**
   * In-flight RPC calls keyed by request id, or null
   */
  private pending: Map<number, PendingCall> | null

  /**
   * Shared timeout sweeper handle for in-flight RPC calls, or null
   */
  private timer: ReturnType<typeof setTimeout> | null

  /**
   * Monotonic deadline the shared RPC sweeper timer is armed for
   */
  private nextDeadline: number

  /**
   * Bound callback driving the shared RPC sweeper timer, or null
   */
  private sweepCallback: (() => void) | null

  /**
   * Whether session close rejection has been wired for RPC calls
   */
  private closeWired: boolean

  /**
   * @param last number of the last request so far
   */
  public constructor(last: number) {
    this.nextId = last
    this.pending = null
    this.timer = null
    this.nextDeadline = Number.POSITIVE_INFINITY
    this.sweepCallback = null
    this.closeWired = false
  }

  /**
   * Number of the last request
   */
  public get last(): number {
    return this.nextId
  }

  /**
   * Sends a request packet and waits for the peer's correlated reply
   * @param session session sending the request
   * @param packet request packet to send
   * @param options per-call timeout and abort signal
   */
  public ask<R>(
    session: Session,
    packet: object,
    options: AskOptions = {},
  ): Promise<R> {
    if (session.address !== null && session.peer === null) {
      return Promise.reject(new Error('RPC is not supported on plain UDP'))
    }

    const protocol = session.protocol
    const terms = protocol?.calls ?? null
    if (protocol === null || terms === null) {
      return Promise.reject(new Error('Protocol has no RPC'))
    }

    if (!session.active) {
      return Promise.reject(new Error('Session closed'))
    }

    const signal = options.signal ?? null
    if (signal?.aborted === true) {
      const reason: unknown = signal.reason
      return Promise.reject(
        reason instanceof Error ? reason : new Error('Request aborted'),
      )
    }

    const timeout = options.timeout ?? terms.timeout
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout > Rpc.maxTimeout) {
      return Promise.reject(new Error('Timeout is invalid'))
    }

    const existing = this.pending
    if (existing !== null && existing.size >= terms.maxPending) {
      return Promise.reject(new Error('Too many pending requests'))
    }

    let body: Uint8Array | null
    try {
      body = protocol.encodeInner(packet)
    } catch (cause) {
      return Promise.reject(
        cause instanceof Error
          ? cause
          : new Error('Encoding failed', { cause }),
      )
    }

    if (body === null) {
      return Promise.reject(new Error('Packet is unknown'))
    }

    if (
      (terms.maxBody !== null && body.length > terms.maxBody) ||
      body.length > 0xffffffff
    ) {
      return Promise.reject(new Error('Request is too large'))
    }

    const id = this.allocateId(existing)
    const envelope = RpcRequest.of({ id, body })
    let encoded: Uint8Array | null
    try {
      encoded = protocol.encode(envelope)
    } catch (cause) {
      return Promise.reject(
        cause instanceof Error
          ? cause
          : new Error('Encoding failed', { cause }),
      )
    }

    if (encoded === null) {
      return Promise.reject(new Error('Packet is unknown'))
    }

    const pending = existing ?? new Map<number, PendingCall>()
    if (existing === null) this.pending = pending

    this.nextId = id
    if (!this.closeWired) {
      this.closeWired = true
      void session.closed.then((): void => {
        this.abort('Session closed')
      })
    }

    const deferred = Promise.withResolvers<R>()
    const deadline = performance.now() + timeout
    const onAbort = this.bindAbort(pending, id, signal)

    pending.set(id, {
      /**
       * Resolves the caller with the decoded reply packet
       */
      resolve: deferred.resolve as (value: unknown) => void,
      /**
       * Rejects the caller with an error
       */
      reject: deferred.reject,
      /**
       * Monotonic expiry timestamp in ms
       */
      deadline,
      /**
       * Caller abort signal, or null
       */
      signal,
      /**
       * Bound abort listener attached to signal, or null
       */
      onAbort,
    })
    this.armTimer(deadline)

    try {
      session.internals.sendEncoded(envelope, encoded)
    } catch (cause) {
      const removed = pending.get(id)
      if (removed !== undefined) {
        pending.delete(id)
        SessionRpc.detachAbort(removed)
        if (pending.size === 0) this.clearTimer()
      }

      return Promise.reject(
        cause instanceof Error ? cause : new Error('Send failed', { cause }),
      )
    }

    return deferred.promise
  }

  /**
   * Settles a pending ask call with an incoming RPC reply
   * @param session session receiving the reply
   * @param reply correlation envelope from the peer
   */
  public settle(session: Session, reply: RpcReply): void {
    const pending = this.pending
    if (pending === null) return

    const entry = pending.get(reply.id)
    if (entry === undefined) return

    pending.delete(reply.id)
    SessionRpc.detachAbort(entry)
    if (pending.size === 0) this.clearTimer()

    if (!reply.ok) {
      entry.reject(
        new Error(reply.error.length > 0 ? reply.error : 'Request failed'),
      )
      return
    }

    const protocol = session.protocol
    if (protocol === null) {
      entry.reject(new Error('Protocol has no RPC'))
      return
    }

    const buffer = ByteBuf.wrapInto(reply.body, SessionRpc.buffer)
    let decoded: object | null
    let remaining: number
    try {
      decoded = protocol.decodeInner(buffer)
      remaining = buffer.readableBytes
    } catch (cause) {
      buffer.clearBacking()
      entry.reject(
        cause instanceof DecoderError
          ? cause
          : new DecoderError('Decoding failed', { cause }),
      )
      return
    }

    buffer.clearBacking()
    if (decoded === null || remaining > 0 || ControlPackets.has(decoded)) {
      entry.reject(new Error('Reply is invalid'))
      return
    }

    entry.resolve(decoded)
  }

  /**
   * Rejects every in-flight RPC call and clears their timers
   * @param reason failure message
   */
  public abort(reason: string): void {
    const pending = this.pending
    if (pending === null || pending.size === 0) return

    this.clearTimer()
    const entries = [...pending.values()]
    pending.clear()
    for (const entry of entries) {
      SessionRpc.detachAbort(entry)
      entry.reject(new Error(reason))
    }
  }

  /**
   * Picks the next unused non-zero 32-bit request identifier
   * @param existing active pending map, or null
   */
  private allocateId(existing: Map<number, PendingCall> | null): number {
    let id = (this.nextId + 1) >>> 0
    if (id === 0) id = 1

    if (existing !== null) {
      while (existing.has(id)) {
        id = (id + 1) >>> 0
        if (id === 0) id = 1
      }
    }

    return id
  }

  /**
   * Attaches a one-shot abort listener to a caller signal, or null
   * @param pending active pending calls map
   * @param id correlation identifier for the call
   * @param signal caller abort signal, or null
   */
  private bindAbort(
    pending: Map<number, PendingCall>,
    id: number,
    signal: AbortSignal | null,
  ): (() => void) | null {
    if (signal === null) return null

    const onAbort = (): void => {
      const removed = pending.get(id)
      if (removed === undefined) return

      pending.delete(id)
      if (pending.size === 0) this.clearTimer()

      const reason: unknown = signal.reason
      removed.reject(
        reason instanceof Error ? reason : new Error('Request aborted'),
      )
    }

    signal.addEventListener('abort', onAbort, {
      /**
       * Fires at most once
       */
      once: true,
    })
    return onAbort
  }

  /**
   * Arms or pulls forward the shared RPC sweeper timer for an earlier deadline
   * @param deadline expiry timestamp in ms
   */
  private armTimer(deadline: number): void {
    if (this.timer !== null && deadline >= this.nextDeadline) return

    if (this.timer !== null) clearTimeout(this.timer)

    this.nextDeadline = deadline
    const delay = Math.min(
      Rpc.maxTimeout,
      Math.max(0, Math.ceil(deadline - performance.now())),
    )
    let sweep = this.sweepCallback
    if (sweep === null) {
      sweep = (): void => {
        this.sweep()
      }
      this.sweepCallback = sweep
    }

    const timer = setTimeout(sweep, delay)
    timer.unref()
    this.timer = timer
  }

  /**
   * Cancels the shared RPC sweeper timer
   */
  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }

    this.nextDeadline = Number.POSITIVE_INFINITY
  }

  /**
   * Rejects expired RPC calls and reschedules the shared timer
   */
  private sweep(): void {
    this.timer = null
    this.nextDeadline = Number.POSITIVE_INFINITY

    const pending = this.pending
    if (pending === null || pending.size === 0) return

    const now = performance.now()
    let earliest = Number.POSITIVE_INFINITY
    let expired: PendingCall[] | null = null

    for (const [id, entry] of pending) {
      if (entry.deadline <= now) {
        pending.delete(id)
        SessionRpc.detachAbort(entry)
        if (expired === null) expired = [entry]
        else expired.push(entry)
      } else if (entry.deadline < earliest) {
        earliest = entry.deadline
      }
    }

    if (earliest < Number.POSITIVE_INFINITY) {
      this.armTimer(Math.max(earliest, now + 1))
    }

    if (expired !== null) {
      for (const entry of expired) {
        entry.reject(new Error('Request timed out'))
      }
    }
  }

  /**
   * Detaches an optional abort listener from a settled RPC call
   * @param entry settled call record
   */
  private static detachAbort(entry: PendingCall): void {
    if (entry.signal !== null && entry.onAbort !== null) {
      entry.signal.removeEventListener('abort', entry.onAbort)
    }
  }
}
