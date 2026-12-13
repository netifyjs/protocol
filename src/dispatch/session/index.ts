import {
  AttributeKey,
  AttributeMap,
  ByteBuf,
  DecoderError,
  RingQueue,
  type Channel,
  type HandlerContext,
  type PacketAddress,
  type ReliablePeer,
} from '@netifyjs/netify'

import { PacketCodec } from '../../codec/index.ts'
import { Arrive, Move } from '../../handoff/packets/index.ts'
import type { Handoff } from '../../handoff/terms/index.ts'
import { Hello, Refused, Welcome } from '../../handshake/packets/index.ts'
import type { Handshake } from '../../handshake/terms/index.ts'
import type { Protocol } from '../../protocol/index.ts'
import { RpcReply, RpcRequest } from '../../rpc/packets/index.ts'
import { Rpc, type AskOptions } from '../../rpc/terms/index.ts'

/**
 * A group that removes a session on disconnect
 */
export type GroupMembership = {
  /**
   * Takes the session out of the group
   * @param session who disconnected
   */
  remove(session: Session): boolean
}

/**
 * Pending RPC request callbacks waiting on a reply
 */
type PendingCall = {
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
   * Monotonic time in ms after which this request expires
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
 * Reusable settlement callbacks for one in-flight async handler
 */
export type HoldSlot = {
  /**
   * Dispatcher instance owning the bound callbacks
   */
  readonly owner: object

  /**
   * Whether a promise is currently attached to this slot
   */
  busy: boolean

  /**
   * Whether settlement drains a reliable UDP peer instead of resuming stream reads
   */
  peer: boolean

  /**
   * Pipeline context for the active promise, or null
   */
  context: HandlerContext | null

  /**
   * Bound fulfillment callback
   */
  readonly fulfilled: (value: unknown) => void

  /**
   * Bound rejection callback
   */
  readonly rejected: (error: unknown) => void
}

/**
 * Sends packets for sessions that share one datagram channel
 */
export type SessionLink = {
  /**
   * Sends a packet to one session
   * @param session who it's for
   * @param packet what's sent
   * @param bytes the packet already encoded, or null
   */
  deliver(session: Session, packet: unknown, bytes: Uint8Array | null): void
}

/**
 * One connection, peer or sender, and whoever is logged in on it
 * @class
 */
export class Session<U = unknown> {
  /**
   * Most arrivals queued while an async peer handler runs
   */
  private static readonly queueLimit: number = 64

  /**
   * Where each channel keeps its session
   */
  private static readonly key: AttributeKey<Session> =
    new AttributeKey<Session>('netify:protocol:session')

  /**
   * Shared empty feature set before handshake agreement
   */
  private static readonly noExtras: ReadonlySet<string> = new Set<string>()

  /**
   * Shared resolved promise for connectionless UDP senders
   */
  private static readonly resolved: Promise<void> = Promise.resolve()

  /**
   * Reusable byte buffer for synchronous RPC reply decoding
   */
  private static readonly rpcBuffer: ByteBuf = ByteBuf.wrap(new Uint8Array(0))

  /**
   * The channel underneath, shared by every peer on UDP
   */
  public readonly channel: Channel

  /**
   * The reliable UDP peer, or null
   */
  public readonly peer: ReliablePeer | null

  /**
   * Where a plain UDP packet came from, or null
   */
  public readonly address: PacketAddress | null

  /**
   * Settles once the connection or peer is gone
   */
  public readonly closed: Promise<void>

  /**
   * Who logged in, or null
   */
  public user: U | null

  /**
   * Versions and features to agree on first, or null
   */
  public readonly handshake: Handshake | null

  /**
   * How players move between shards, or null
   */
  public readonly handoff: Handoff | null

  /**
   * Rate limit slots allocated on first access, or null
   */
  private meterSlots: number[] | null

  /**
   * Whether handshake, arrival or departure intercepts normal packet dispatch
   */
  public gated: boolean

  /**
   * Version both ends agreed on, or null
   */
  private agreed: number | null

  /**
   * Features both ends agreed on
   */
  private extras: ReadonlySet<string>

  /**
   * Whether the handshake turned this session away
   */
  private turned: boolean

  /**
   * Whether the player is heading to another shard
   */
  private leaving: boolean

  /**
   * Whether a handoff arrival claim is in flight
   */
  private claiming: boolean

  /**
   * Whether a peer session has ended
   */
  private gone: boolean

  /**
   * Whether the Closed lifecycle event has already been emitted
   */
  private closedEmitted: boolean

  /**
   * Active async handlers running for a peer session
   */
  private work: number

  /**
   * Packets waiting behind an async handler on a peer session, or null
   */
  private queued: RingQueue<unknown> | null

  /**
   * Sends for UDP sessions, or null for channels
   */
  private readonly link: SessionLink | null

  /**
   * Settles closed for peers
   */
  private readonly ending: PromiseWithResolvers<undefined> | null

  /**
   * Wire protocol attached to this session, or null
   */
  public readonly protocol: Protocol | null

  /**
   * Last allocated RPC request id
   */
  private nextRpcId: number

  /**
   * In-flight RPC calls keyed by request id, or null
   */
  private pendingRpc: Map<number, PendingCall> | null

  /**
   * Shared timeout sweeper handle for in-flight RPC calls, or null
   */
  private rpcTimer: ReturnType<typeof setTimeout> | null

  /**
   * Monotonic deadline the shared RPC sweeper timer is armed for
   */
  private rpcNextDeadline: number

  /**
   * Bound callback driving the shared RPC sweeper timer, or null
   */
  private rpcSweep: (() => void) | null

  /**
   * Whether session close rejection has been wired for RPC calls
   */
  private rpcCloseWired: boolean

  /**
   * Number of invalid inbound packets received on this session
   */
  private invalidHits: number

  /**
   * Cached sole outbound codec for stream staging, or null
   */
  private directCodec: PacketCodec | null

  /**
   * Pipeline version the cached codec belongs to
   */
  private directVersion: number

  /**
   * Per-session attribute map allocated on first access, or null
   */
  private bag: AttributeMap | null

  /**
   * Active groups this session belongs to, allocated on first join, or null
   */
  private groups: Set<GroupMembership> | null

  /**
   * Reusable async settlement slot for stream reads, or null
   */
  public holdSlot: HoldSlot | null

  /**
   * Whether session close cleanup has been wired for group memberships
   */
  private groupsCloseWired: boolean

  /**
   * Starts with nobody logged in
   * @param channel the channel underneath
   * @param peer the reliable UDP peer, or null
   * @param address the plain UDP sender, or null
   * @param link what sends for UDP sessions, or null
   * @param handshake terms to agree on first, or null
   * @param handoff how players move between shards, or null
   * @param protocol wire protocol attached to this session, or null
   */
  private constructor(
    channel: Channel,
    peer: ReliablePeer | null,
    address: PacketAddress | null,
    link: SessionLink | null,
    handshake: Handshake | null,
    handoff: Handoff | null,
    protocol: Protocol | null,
  ) {
    this.channel = channel
    this.peer = peer
    this.address = address
    this.link = link
    this.handshake = handshake
    this.handoff = handoff
    this.protocol = protocol
    this.meterSlots = null
    this.user = null
    this.agreed = null
    this.extras = Session.noExtras
    this.turned = false
    this.leaving = false
    this.claiming = false
    this.gated = handshake !== null
    this.gone = false
    this.closedEmitted = false
    this.work = 0
    this.queued = null
    this.nextRpcId = 0
    this.pendingRpc = null
    this.rpcTimer = null
    this.rpcNextDeadline = Number.POSITIVE_INFINITY
    this.rpcSweep = null
    this.rpcCloseWired = false
    this.invalidHits = 0
    this.directCodec = null
    this.directVersion = -1
    this.bag = null
    this.groups = null
    this.holdSlot = null
    this.groupsCloseWired = false
    this.ending = peer === null ? null : Promise.withResolvers<undefined>()
    this.closed =
      this.ending?.promise ??
      (address === null ? channel.closed : Session.resolved)
  }

  /**
   * The session a channel already has, or a fresh one
   * @param channel the connection to look on
   */
  public static of<U>(channel: Channel): Session<U> {
    const known = channel.attributes.get<Session>(Session.key)
    if (known !== null) return known as Session<U>

    const codec = PacketCodec.on(channel)
    const session = new Session<U>(
      channel,
      null,
      null,
      null,
      codec?.handshake ?? null,
      codec?.handoff ?? null,
      codec?.protocol ?? null,
    )
    if (codec !== null) session.invalidHits = codec.bindInvalid(session)

    channel.attributes.set<Session>(Session.key, session)
    return session
  }

  /**
   * A session for one reliable UDP peer
   * @param channel the shared datagram channel
   * @param peer the peer
   * @param link what sends its packets
   * @param handshake terms to agree on first, or null
   * @param handoff how players move between shards, or null
   * @param protocol wire protocol attached to this session, or null
   */
  public static peer<U>(
    channel: Channel,
    peer: ReliablePeer,
    link: SessionLink,
    handshake: Handshake | null,
    handoff: Handoff | null = null,
    protocol: Protocol | null = null,
  ): Session<U> {
    return new Session<U>(
      channel,
      peer,
      null,
      link,
      handshake,
      handoff,
      protocol,
    )
  }

  /**
   * A session for one plain UDP packet, replies go back to its sender
   * @param channel the shared datagram channel
   * @param address who sent it
   * @param link what sends the replies
   * @param protocol wire protocol attached to this session, or null
   */
  public static sender<U>(
    channel: Channel,
    address: PacketAddress,
    link: SessionLink,
    protocol: Protocol | null = null,
  ): Session<U> {
    const copy: PacketAddress = {
      /**
       * The sender's host
       */
      hostname: address.hostname,
      /**
       * The sender's port
       */
      port: address.port,
    }

    return new Session<U>(channel, null, copy, link, null, null, protocol)
  }

  /**
   * Version both ends agreed on, or null
   */
  public get version(): number | null {
    return this.agreed
  }

  /**
   * Features both ends agreed on
   */
  public get features(): ReadonlySet<string> {
    return this.extras
  }

  /**
   * Whether both ends agreed on a feature
   * @param feature feature name to check
   */
  public has(feature: string): boolean {
    return this.extras.has(feature)
  }

  /**
   * When each rate limit on this session frees up again, in ms
   */
  public get meters(): number[] {
    let slots = this.meterSlots
    if (slots === null) {
      slots = []
      this.meterSlots = slots
    }

    return slots
  }

  /**
   * Per-session state shared across handlers and guards
   */
  public get attributes(): AttributeMap {
    let bag = this.bag
    if (bag === null) {
      bag = new AttributeMap()
      this.bag = bag
    }

    return bag
  }

  /**
   * Whether the handshake still has to finish
   */
  public get waiting(): boolean {
    return this.handshake !== null && this.agreed === null
  }

  /**
   * Whether the handshake turned this session away
   */
  public get refused(): boolean {
    return this.turned
  }

  /**
   * Settles the handshake
   * @param version what both ends speak
   * @param features extras both ends support
   */
  public agree(version: number, features: readonly string[]): void {
    this.agreed = version
    this.extras = new Set<string>(features)
    this.gated = this.claiming || this.leaving
    if (this.link === null) PacketCodec.on(this.channel)?.markReady()
  }

  /**
   * Whether the player is heading to another shard
   */
  public get moving(): boolean {
    return this.leaving
  }

  /**
   * Whether a handoff arrival claim is in flight
   */
  public get arriving(): boolean {
    return this.claiming
  }

  /**
   * Whether this session's underlying connection or peer is still live
   */
  public get active(): boolean {
    return this.peer !== null ? !this.gone : this.channel.isActive
  }

  /**
   * Marks a handoff arrival claim as running
   */
  public beginArrival(): void {
    this.claiming = true
    this.gated = true
  }

  /**
   * Clears the in-flight handoff arrival flag
   */
  public finishArrival(): void {
    this.claiming = false
    this.gated = this.waiting || this.leaving
  }

  /**
   * Marks the handshake as failed
   */
  public refuse(): void {
    this.turned = true
  }

  /**
   * Sends a packet, at the end of the read or turn on streams
   * @param packet anything the protocol knows how to encode
   */
  public send(packet: unknown): void {
    if (!this.active) return

    if (this.link !== null) {
      this.link.deliver(this, packet, null)
      return
    }

    const codec = this.resolveDirectCodec()
    if (codec?.sendDirect(this.channel, packet) === true) return

    this.channel.writeAndFlush(packet)
  }

  /**
   * Sends a packet that has already been encoded and validated for the wire
   * @param packet packet instance for framed or reliable links
   * @param encoded pre-encoded wire bytes
   */
  public sendEncoded(packet: unknown, encoded: Uint8Array): void {
    if (!this.active) return

    if (this.link !== null) {
      this.link.deliver(this, packet, encoded)
      return
    }

    const codec = this.resolveDirectCodec()
    if (codec !== null) {
      if (!codec.framed()) {
        this.channel.send(encoded)
        return
      }

      const payload = codec.rawFrame(encoded)
      if (payload !== null) {
        this.channel.queueOutbound(payload)
        this.channel.flushDirect()
        return
      }
    }

    this.channel.writeAndFlush(packet)
  }

  /**
   * Sends a batch of packets, flushing streams once at the end
   * @param packets ordered packets to encode and deliver
   */
  public sendMany(packets: readonly object[]): void {
    const length = packets.length
    if (length === 0 || !this.active) return

    if (length === 1) {
      const first = packets[0]
      if (first !== undefined) this.send(first)
      return
    }

    const link = this.link
    if (link !== null) {
      for (let index = 0; index < length; index++) {
        const packet = packets[index]
        if (packet !== undefined) link.deliver(this, packet, null)
      }

      return
    }

    const codec = this.resolveDirectCodec()
    let allDirect = codec !== null
    for (let index = 0; index < length; index++) {
      const packet = packets[index]
      if (packet === undefined) continue
      if (codec?.stageDirect(this.channel, packet) === true) continue

      allDirect = false
      this.channel.write(packet)
    }

    if (allDirect) this.channel.flushDirect()
    else this.channel.flush()
  }

  /**
   * Cached sole outbound codec for direct writes, or null
   */
  public get directOutbound(): PacketCodec | null {
    return this.resolveDirectCodec()
  }

  /**
   * Resolves the cached sole outbound codec for direct staging, or null
   */
  private resolveDirectCodec(): PacketCodec | null {
    const channel = this.channel
    const version = channel.pipeline.version
    if (version !== this.directVersion) {
      const attached = PacketCodec.on(channel)
      this.directCodec = attached?.soleOutbound === true ? attached : null
      this.directVersion = version
    }

    return this.directCodec
  }

  /**
   * Sends a request packet and waits for the peer's correlated reply
   * @param packet request packet to send
   * @param options per-call timeout and abort signal
   */
  public ask<R>(packet: object, options: AskOptions = {}): Promise<R> {
    if (this.address !== null && this.peer === null) {
      return Promise.reject(new Error('RPC is not supported on plain UDP'))
    }

    const protocol = this.protocol
    const terms = protocol?.calls ?? null
    if (protocol === null || terms === null) {
      return Promise.reject(new Error('Protocol has no RPC'))
    }

    if (!this.active) {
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

    const existing = this.pendingRpc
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

    let id = (this.nextRpcId + 1) >>> 0
    if (id === 0) id = 1
    if (existing !== null) {
      while (existing.has(id)) {
        id = (id + 1) >>> 0
        if (id === 0) id = 1
      }
    }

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
    if (existing === null) this.pendingRpc = pending

    this.nextRpcId = id
    if (!this.rpcCloseWired) {
      this.rpcCloseWired = true
      void this.closed.then((): void => {
        this.abortPending('Session closed')
      })
    }

    const deferred = Promise.withResolvers<R>()
    const deadline = performance.now() + timeout
    let onAbort: (() => void) | null = null

    if (signal !== null) {
      onAbort = (): void => {
        const removed = pending.get(id)
        if (removed === undefined) return

        pending.delete(id)
        if (pending.size === 0) this.clearRpcTimer()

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
       * Monotonic time in ms after which this request expires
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
    this.armRpcTimer(deadline)

    try {
      this.sendEncoded(envelope, encoded)
    } catch (cause) {
      const removed = pending.get(id)
      if (removed !== undefined) {
        pending.delete(id)
        Session.detachAbort(removed)
        if (pending.size === 0) this.clearRpcTimer()
      }

      return Promise.reject(
        cause instanceof Error ? cause : new Error('Send failed', { cause }),
      )
    }

    return deferred.promise
  }

  /**
   * Settles a pending ask call with an incoming RPC reply
   * @param reply correlation envelope from the peer
   */
  public settleRpc(reply: RpcReply): void {
    const pending = this.pendingRpc
    if (pending === null) return

    const entry = pending.get(reply.id)
    if (entry === undefined) return

    pending.delete(reply.id)
    Session.detachAbort(entry)
    if (pending.size === 0) this.clearRpcTimer()

    if (!reply.ok) {
      entry.reject(
        new Error(reply.error.length > 0 ? reply.error : 'Request failed'),
      )
      return
    }

    const protocol = this.protocol
    if (protocol === null) {
      entry.reject(new Error('Protocol has no RPC'))
      return
    }

    const buffer = ByteBuf.wrapInto(reply.body, Session.rpcBuffer)
    let decoded: object | null
    let remaining: number
    try {
      decoded = protocol.decodeInner(buffer)
      remaining = buffer.readableBytes
    } catch (cause) {
      buffer.clearBacking()
      protocol.clearFailurePolicy()
      entry.reject(
        cause instanceof DecoderError
          ? cause
          : new DecoderError('Decoding failed', { cause }),
      )
      return
    }

    buffer.clearBacking()
    if (
      decoded === null ||
      remaining > 0 ||
      decoded instanceof RpcRequest ||
      decoded instanceof RpcReply ||
      decoded instanceof Hello ||
      decoded instanceof Welcome ||
      decoded instanceof Refused ||
      decoded instanceof Move ||
      decoded instanceof Arrive
    ) {
      entry.reject(new Error('Reply is invalid'))
      return
    }

    entry.resolve(decoded)
  }

  /**
   * Rejects every in-flight RPC call and clears their timers
   * @param reason failure message
   */
  public abortPending(reason: string): void {
    const pending = this.pendingRpc
    if (pending === null || pending.size === 0) return

    this.clearRpcTimer()
    const entries = [...pending.values()]
    pending.clear()
    for (const entry of entries) {
      Session.detachAbort(entry)
      entry.reject(new Error(reason))
    }
  }

  /**
   * Arms or pulls forward the shared RPC sweeper timer for an earlier deadline
   * @param deadline expiry timestamp in ms
   */
  private armRpcTimer(deadline: number): void {
    if (this.rpcTimer !== null && deadline >= this.rpcNextDeadline) return

    if (this.rpcTimer !== null) clearTimeout(this.rpcTimer)

    this.rpcNextDeadline = deadline
    const delay = Math.min(
      Rpc.maxTimeout,
      Math.max(0, Math.ceil(deadline - performance.now())),
    )
    let sweep = this.rpcSweep
    if (sweep === null) {
      sweep = (): void => {
        this.sweepRpc()
      }
      this.rpcSweep = sweep
    }

    const timer = setTimeout(sweep, delay)
    timer.unref()
    this.rpcTimer = timer
  }

  /**
   * Cancels the shared RPC sweeper timer
   */
  private clearRpcTimer(): void {
    if (this.rpcTimer !== null) {
      clearTimeout(this.rpcTimer)
      this.rpcTimer = null
    }

    this.rpcNextDeadline = Number.POSITIVE_INFINITY
  }

  /**
   * Rejects expired RPC calls and reschedules the shared timer for the next deadline
   */
  private sweepRpc(): void {
    this.rpcTimer = null
    this.rpcNextDeadline = Number.POSITIVE_INFINITY

    const pending = this.pendingRpc
    if (pending === null || pending.size === 0) return

    const now = performance.now()
    let earliest = Number.POSITIVE_INFINITY
    let expired: PendingCall[] | null = null

    for (const [id, entry] of pending) {
      if (entry.deadline <= now) {
        pending.delete(id)
        Session.detachAbort(entry)
        if (expired === null) expired = [entry]
        else expired.push(entry)
      } else if (entry.deadline < earliest) {
        earliest = entry.deadline
      }
    }

    if (earliest < Number.POSITIVE_INFINITY) {
      this.armRpcTimer(Math.max(earliest, now + 1))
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

  /**
   * Records an invalid inbound packet and returns the cumulative count
   */
  public recordInvalid(): number {
    this.invalidHits += 1
    return this.invalidHits
  }

  /**
   * Registers an active group membership for disconnect cleanup
   * @param group group this session joined
   */
  public trackGroup(group: GroupMembership): void {
    let groups = this.groups
    if (groups === null) {
      groups = new Set<GroupMembership>()
      this.groups = groups
    }

    groups.add(group)
    if (!this.groupsCloseWired) {
      this.groupsCloseWired = true
      void this.closed.then((): void => {
        const active = this.groups
        if (active === null || active.size === 0) return

        this.groups = null
        for (const member of active) member.remove(this)
      })
    }
  }

  /**
   * Detaches a group membership after leaving it
   * @param group group this session left
   */
  public untrackGroup(group: GroupMembership): void {
    this.groups?.delete(group)
  }

  /**
   * Claims single emission of the Closed lifecycle event, false if already emitted
   */
  public markClosed(): boolean {
    if (this.closedEmitted) return false

    this.closedEmitted = true
    return true
  }

  /**
   * Marks the player as heading to another shard
   */
  public leave(): void {
    this.leaving = true
    this.gated = true
  }

  /**
   * Sends the logged in player to another shard with their state
   * @param shard where they go
   */
  public move(shard: number): Promise<void> {
    const handoff = this.handoff
    if (handoff === null) throw new Error('Protocol is not sharded')
    if (this.leaving) throw new Error('Session is already moving')
    if (this.user === null) throw new Error('Session has no user')

    const move = handoff.depart(shard, this.user)

    this.leave()
    this.send(move)
    return this.close()
  }

  /**
   * Whether an async handler is running for this peer session
   */
  public get isBusy(): boolean {
    return this.work > 0
  }

  /**
   * Marks an async handler as running for this peer session
   */
  public beginWork(): void {
    this.work += 1
  }

  /**
   * Marks one running async handler finished for this peer session
   */
  public endWork(): void {
    if (this.work > 0) this.work -= 1
  }

  /**
   * Queues a message behind an in-flight async peer handler, false if full
   * @param message packet or event
   * @param force bypasses the cap for a final close event
   */
  public enqueue(message: unknown, force = false): boolean {
    const queue = this.queued ?? new RingQueue<unknown>()
    if (!force && queue.length >= Session.queueLimit) return false

    queue.push(message)
    this.queued = queue
    return true
  }

  /**
   * Next message waiting behind an async peer handler, or undefined
   */
  public dequeue(): unknown {
    const queue = this.queued
    if (queue === null || queue.length === 0) return undefined

    const next = queue.shift()
    if (queue.length === 0) this.queued = null
    return next
  }

  /**
   * Hangs up once what's queued has gone out
   */
  public close(): Promise<void> {
    if (this.peer !== null) this.peer.close()
    else if (this.address === null) return this.channel.close()

    return this.closed
  }

  /**
   * Marks a peer's session as gone
   */
  public end(): void {
    this.gone = true
    this.abortPending('Session closed')
    this.ending?.resolve(undefined)
  }
}
