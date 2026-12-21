import { DecoderError } from '@netifyjs/netify/errors'

import { ReservedPackets } from '../../../dispatch/reserved/index.ts'
import {
  type RpcReply,
  RpcRequest,
} from '../../../session/rpc/packets/index.ts'
import type { BrowserWire } from '../../terms/wire/index.ts'
import type { BrowserAskOptions } from '../ask/index.ts'
import type { BrowserSocket } from '../socket/index.ts'

/**
 * Pending RPC request waiting for a reply
 */
export type PendingCall = {
  /**
   * Resolves with the decoded reply packet
   */
  readonly resolve: (value: unknown) => void

  /**
   * Rejects with an error
   */
  readonly reject: (reason: Error) => void

  /**
   * Monotonic expiration timestamp in ms
   */
  readonly deadline: number

  /**
   * Optional caller abort signal
   */
  readonly signal: AbortSignal | null

  /**
   * Bound abort listener attached to signal, or null
   */
  readonly onAbort: (() => void) | null
}

/**
 * Correlated RPC request tracking, timeouts and envelope settlement
 * @class
 */
export class ClientRpc {
  /**
   * Longest timeout supported by signed 32-bit timers, in ms
   */
  public static readonly maxTimeout: number = 2_147_483_647

  /**
   * Shared UTF-8 encoder for fallback text RPC envelopes
   */
  private static readonly textEncoder: TextEncoder =
    /* @__PURE__ */ new TextEncoder()

  /**
   * Active wire protocol
   */
  private readonly protocol: BrowserWire

  /**
   * Default RPC timeout in ms
   */
  private readonly timeout: number

  /**
   * Cap on concurrent in-flight RPC requests
   */
  private readonly maxPending: number

  /**
   * Maximum encoded RPC request body size in bytes, or null
   */
  private readonly maxBody: number | null

  /**
   * In-flight RPC calls keyed by correlation id
   */
  private readonly pending: Map<number, PendingCall>

  /**
   * Shared RPC timeout sweeper timer, or null
   */
  private timer: ReturnType<typeof setTimeout> | null

  /**
   * Monotonic deadline for which timer is armed
   */
  private timerAt: number

  /**
   * Last allocated RPC correlation id
   */
  private nextId: number

  /**
   * @param protocol active wire protocol
   * @param timeout default RPC timeout in ms
   * @param maxPending cap on concurrent in-flight RPC requests
   * @param maxBody maximum encoded request body size in bytes, or null
   */
  public constructor(
    protocol: BrowserWire,
    timeout: number,
    maxPending: number,
    maxBody: number | null,
  ) {
    this.protocol = protocol
    this.timeout = timeout
    this.maxPending = maxPending
    this.maxBody = maxBody
    this.pending = new Map<number, PendingCall>()
    this.timer = null
    this.timerAt = Number.POSITIVE_INFINITY
    this.nextId = 0
  }

  /**
   * Sends a correlated RPC request and resolves with the decoded reply packet
   * @param socket open WebSocket instance
   * @param packet outbound request packet
   * @param options optional timeout and abort signal
   */
  public ask<R extends object>(
    socket: BrowserSocket,
    packet: object,
    options: BrowserAskOptions = {},
  ): Promise<R> {
    const signal = options.signal ?? null
    if (signal?.aborted) {
      const reason: unknown = signal.reason
      return Promise.reject(
        reason instanceof Error ? reason : new Error('Request aborted'),
      )
    }

    const rawTimeout = options.timeout ?? this.timeout
    if (!Number.isFinite(rawTimeout) || rawTimeout <= 0) {
      return Promise.reject(new Error('Timeout is invalid'))
    }

    const timeout = Math.min(rawTimeout, ClientRpc.maxTimeout)
    if (this.pending.size >= this.maxPending) {
      return Promise.reject(new Error('Too many pending requests'))
    }

    let body: Uint8Array
    let envelope: RpcRequest
    let encoded: string | Uint8Array
    let id: number
    try {
      this.protocol.enableRpc()
      body = this.encodeInner(packet)
      if (
        (this.maxBody !== null && body.length > this.maxBody) ||
        body.length > 0xffffffff
      ) {
        return Promise.reject(new Error('Request is too large'))
      }

      id = this.allocateId()
      envelope = RpcRequest.of({ id, body })
      encoded = this.protocol.encode(envelope)
    } catch (cause) {
      return Promise.reject(
        cause instanceof Error
          ? cause
          : new Error('Encoding failed', { cause }),
      )
    }

    const deferred = Promise.withResolvers<R>()
    const deadline = performance.now() + timeout
    let onAbort: (() => void) | null = null

    if (signal !== null) {
      onAbort = (): void => {
        const removed = this.pending.get(id)
        if (removed === undefined) return

        this.pending.delete(id)
        if (this.pending.size === 0) this.clearTimer()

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
    }

    this.pending.set(id, {
      /**
       * Resolves caller with decoded reply packet
       */
      resolve: deferred.resolve as (value: unknown) => void,
      /**
       * Rejects caller on failure
       */
      reject: deferred.reject,
      /**
       * Monotonic expiration timestamp in ms
       */
      deadline,
      /**
       * Optional caller abort signal
       */
      signal,
      /**
       * Bound abort listener, or null
       */
      onAbort,
    })
    this.armTimer(deadline)

    try {
      socket.send(encoded)
    } catch (cause) {
      const removed = this.pending.get(id)
      if (removed !== undefined) {
        this.pending.delete(id)
        ClientRpc.detachAbort(removed)
        if (this.pending.size === 0) this.clearTimer()
        deferred.reject(
          cause instanceof Error ? cause : new Error('Send failed', { cause }),
        )
      }
    }

    return deferred.promise
  }

  /**
   * Resolves or rejects a pending RPC call from an incoming reply envelope
   * @param reply correlation reply envelope
   */
  public settle(reply: RpcReply): void {
    const entry = this.pending.get(reply.id)
    if (entry === undefined) return

    this.pending.delete(reply.id)
    ClientRpc.detachAbort(entry)
    if (this.pending.size === 0) this.clearTimer()

    if (!reply.ok) {
      entry.reject(
        new Error(reply.error.length > 0 ? reply.error : 'Request failed'),
      )
      return
    }

    let decoded: object
    try {
      decoded =
        this.protocol.decodeInner !== undefined
          ? this.protocol.decodeInner(reply.body)
          : this.protocol.decode(reply.body)
    } catch (cause) {
      entry.reject(
        cause instanceof DecoderError
          ? cause
          : new DecoderError('Decoding failed', { cause }),
      )
      return
    }

    if (ReservedPackets.has(decoded)) {
      entry.reject(new Error('Reply is invalid'))
      return
    }

    entry.resolve(decoded)
  }

  /**
   * Rejects every pending RPC call with one error message
   * @param reason failure message
   */
  public abortAll(reason: string): void {
    if (this.pending.size === 0) return

    this.clearTimer()
    const entries = [...this.pending.values()]
    this.pending.clear()

    const error = new Error(reason)
    for (const entry of entries) {
      ClientRpc.detachAbort(entry)
      entry.reject(error)
    }
  }

  /**
   * Encodes an inner RPC request packet into bytes
   * @param packet outbound request packet
   */
  private encodeInner(packet: object): Uint8Array {
    if (this.protocol.encodeInner !== undefined) {
      return this.protocol.encodeInner(packet)
    }

    const encoded = this.protocol.encode(packet)
    if (encoded instanceof Uint8Array) return encoded

    return ClientRpc.textEncoder.encode(encoded)
  }

  /**
   * Picks the next unused non-zero uint32 RPC id
   */
  private allocateId(): number {
    let id = (this.nextId + 1) >>> 0
    if (id === 0) id = 1
    while (this.pending.has(id)) {
      id = (id + 1) >>> 0
      if (id === 0) id = 1
    }

    this.nextId = id
    return id
  }

  /**
   * Arms the shared RPC timeout sweeper for an earlier deadline
   * @param deadline monotonic expiration timestamp in ms
   */
  private armTimer(deadline: number): void {
    if (this.timer !== null && deadline >= this.timerAt) return

    this.clearTimer()
    this.timerAt = deadline
    const wait = Math.min(
      Math.max(1, Math.ceil(deadline - performance.now())),
      ClientRpc.maxTimeout,
    )
    this.timer = setTimeout((): void => {
      this.sweep()
    }, wait)
  }

  /**
   * Rejects expired RPC calls and re-arms the sweeper for the next deadline
   */
  private sweep(): void {
    this.timer = null
    this.timerAt = Number.POSITIVE_INFINITY

    const now = performance.now()
    const expired: PendingCall[] = []
    let earliest = Number.POSITIVE_INFINITY

    for (const [id, entry] of this.pending) {
      if (entry.deadline <= now) {
        this.pending.delete(id)
        expired.push(entry)
      } else if (entry.deadline < earliest) {
        earliest = entry.deadline
      }
    }

    if (earliest < Number.POSITIVE_INFINITY) this.armTimer(earliest)

    for (const entry of expired) {
      ClientRpc.detachAbort(entry)
      entry.reject(new Error('Request timed out'))
    }
  }

  /**
   * Cancels the active RPC sweeper timer
   */
  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }

    this.timerAt = Number.POSITIVE_INFINITY
  }

  /**
   * Removes an abort listener from a settled RPC call
   * @param entry pending call entry
   */
  private static detachAbort(entry: PendingCall): void {
    if (entry.signal !== null && entry.onAbort !== null) {
      entry.signal.removeEventListener('abort', entry.onAbort)
    }
  }
}
