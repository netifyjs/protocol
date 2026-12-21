import {
  AttributeKey,
  AttributeMap,
  type Channel,
  type PacketAddress,
  type ReliablePeer,
} from '@netifyjs/netify'

import { PacketCodec } from '../../../protocol/codec/index.ts'
import type { Handoff } from '../../../shards/handoff/terms/index.ts'
import type { Handshake } from '../../../session/handshake/terms/index.ts'
import type { Protocol } from '../../../protocol/index.ts'
import type { RpcReply } from '../../../session/rpc/packets/index.ts'
import type { AskOptions } from '../../../session/rpc/terms/index.ts'
import { SessionGate } from '../gate/index.ts'
import { SessionGroups } from '../groups/index.ts'
import type { HoldSlot } from '../hold/index.ts'
import type { SessionLink } from '../link/index.ts'
import type { GroupMembership } from '../membership/index.ts'
import { SessionOutbound } from '../outbound/index.ts'
import { SessionQueue } from '../queue/index.ts'
import { SessionRpc } from '../rpc/index.ts'

/**
 * One connection, peer or sender, and whoever is logged in on it
 * @class
 */
export class Session<U = unknown> {
  /**
   * Where each channel keeps its session
   */
  private static readonly key: AttributeKey<Session> =
    new AttributeKey<Session>('netify:protocol:session')

  /**
   * Shared resolved promise for connectionless UDP senders
   */
  private static readonly resolved: Promise<void> = Promise.resolve()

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
   * Wire protocol attached to this session, or null
   */
  public readonly protocol: Protocol | null

  /**
   * Whether handshake, arrival or departure intercepts normal packet dispatch
   */
  public gated: boolean

  /**
   * Reusable async settlement slot for stream reads, or null
   */
  public holdSlot: HoldSlot | null

  /**
   * First dispatcher to keep rate limit meters here, or null
   */
  private meterOwner: object | null

  /**
   * Its rate limit meters, or null
   */
  private meterSlots: number[] | null

  /**
   * Meters of any later dispatchers, or null
   */
  private otherMeters: Map<object, number[]> | null

  /**
   * Whether a peer session has ended
   */
  private gone: boolean

  /**
   * Whether the Closed lifecycle event has already been emitted
   */
  private closedEmitted: boolean

  /**
   * Sends for UDP sessions, or null for channels
   */
  private readonly link: SessionLink | null

  /**
   * Direct outbound writer for stream channels, or null
   */
  private readonly outbound: SessionOutbound | null

  /**
   * Settles closed for peers, or null
   */
  private readonly ending: PromiseWithResolvers<undefined> | null

  /**
   * Handshake and handoff state tracker, or null
   */
  private gate: SessionGate | null

  /**
   * Peer arrival serialisation queue, or null
   */
  private queue: SessionQueue | null

  /**
   * Pending RPC tracker allocated on first ask, or null
   */
  private rpc: SessionRpc | null

  /**
   * Group membership cleanup tracker, or null
   */
  private groups: SessionGroups | null

  /**
   * Number of invalid inbound packets received on this session
   */
  private invalidHits: number

  /**
   * Per-session attribute map allocated on first access, or null
   */
  private bag: AttributeMap | null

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
    this.outbound = link === null ? new SessionOutbound(channel) : null
    this.handshake = handshake
    this.handoff = handoff
    this.protocol = protocol
    this.gate =
      handshake !== null || handoff !== null
        ? new SessionGate(handshake, handoff)
        : null
    this.meterOwner = null
    this.meterSlots = null
    this.otherMeters = null
    this.user = null
    this.gated = handshake !== null
    this.gone = false
    this.closedEmitted = false
    this.queue = null
    this.rpc = null
    this.groups = null
    this.invalidHits = 0
    this.bag = null
    this.holdSlot = null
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
   * A session for one plain UDP packet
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
    return this.gate?.version ?? null
  }

  /**
   * Features both ends agreed on
   */
  public get features(): ReadonlySet<string> {
    return this.gate?.features ?? SessionGate.noExtras
  }

  /**
   * Whether both ends agreed on a feature
   * @param feature feature name to check
   */
  public has(feature: string): boolean {
    return this.gate?.has(feature) ?? false
  }

  /**
   * Rate limit meters of the first dispatcher that kept any
   */
  public get meters(): number[] {
    this.meterSlots ??= []
    return this.meterSlots
  }

  /**
   * Rate limit meters one dispatcher keeps on this session
   * @param owner whoever numbers the meters
   */
  public metersOf(owner: object): number[] {
    this.meterOwner ??= owner
    if (this.meterOwner === owner) return this.meters

    this.otherMeters ??= new Map<object, number[]>()
    const known = this.otherMeters.get(owner)
    if (known !== undefined) return known

    const added: number[] = []
    this.otherMeters.set(owner, added)
    return added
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
    return this.gate?.waiting ?? false
  }

  /**
   * Whether the handshake turned this session away
   */
  public get refused(): boolean {
    return this.gate?.refused ?? false
  }

  /**
   * Settles the handshake
   * @param version what both ends speak
   * @param features extras both ends support
   */
  public agree(version: number, features: readonly string[]): void {
    this.gated = this.ensureGate().agree(version, features)
    if (this.link === null) PacketCodec.on(this.channel)?.markReady()
  }

  /**
   * Whether the player is heading to another shard
   */
  public get moving(): boolean {
    return this.gate?.moving ?? false
  }

  /**
   * Whether a handoff arrival claim is in flight
   */
  public get arriving(): boolean {
    return this.gate?.arriving ?? false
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
    this.gated = this.ensureGate().beginArrival()
  }

  /**
   * Clears the in-flight handoff arrival flag
   */
  public finishArrival(): void {
    this.gated = this.ensureGate().finishArrival()
  }

  /**
   * Marks the handshake as failed
   */
  public refuse(): void {
    this.ensureGate().refuse()
  }

  /**
   * Sends a packet, flushing at the end of the read or turn on streams
   * @param packet anything the protocol knows how to encode
   */
  public send(packet: unknown): void {
    if (!this.active) return

    if (this.link !== null) {
      this.link.deliver(this, packet, null)
      return
    }

    this.outbound?.send(packet)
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

    this.outbound?.sendEncoded(packet, encoded)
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

    if (this.link !== null) {
      SessionOutbound.deliverMany(this, this.link, packets)
      return
    }

    this.outbound?.sendMany(packets)
  }

  /**
   * Cached sole outbound codec for direct writes, or null
   */
  public get directOutbound(): PacketCodec | null {
    return this.outbound?.resolveDirectCodec() ?? null
  }

  /**
   * Sends a request packet and waits for the peer's correlated reply
   * @param packet request packet to send
   * @param options per-call timeout and abort signal
   */
  public ask<R>(packet: object, options: AskOptions = {}): Promise<R> {
    let rpc = this.rpc
    if (rpc === null) {
      rpc = new SessionRpc()
      this.rpc = rpc
    }

    return rpc.ask<R>(this, packet, options)
  }

  /**
   * Settles a pending ask call with an incoming RPC reply
   * @param reply correlation envelope from the peer
   */
  public settleRpc(reply: RpcReply): void {
    this.rpc?.settle(this, reply)
  }

  /**
   * Rejects every in-flight RPC call and clears their timers
   * @param reason failure message
   */
  public abortPending(reason: string): void {
    this.rpc?.abort(reason)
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
      groups = new SessionGroups()
      this.groups = groups
    }

    groups.track(this, group)
  }

  /**
   * Detaches a group membership after leaving it
   * @param group group this session left
   */
  public untrackGroup(group: GroupMembership): void {
    this.groups?.untrack(group)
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
    this.gated = this.ensureGate().leave()
  }

  /**
   * Sends the logged in player to another shard with their state
   * @param shard where they go
   */
  public move(shard: number): Promise<void> {
    const move = this.ensureGate().depart<U>(this, shard)
    this.gated = true
    this.send(move)
    return this.close()
  }

  /**
   * Whether an async handler is running for this peer session
   */
  public get isBusy(): boolean {
    return this.queue?.isBusy ?? false
  }

  /**
   * Marks an async handler as running for this peer session
   */
  public beginWork(): void {
    let queue = this.queue
    if (queue === null) {
      queue = new SessionQueue()
      this.queue = queue
    }

    queue.beginWork()
  }

  /**
   * Marks one running async handler finished for this peer session
   */
  public endWork(): void {
    this.queue?.endWork()
  }

  /**
   * Queues a message behind an in-flight async peer handler, false if full
   * @param message packet or event
   * @param force bypasses the cap for a final close event
   */
  public enqueue(message: unknown, force = false): boolean {
    let queue = this.queue
    if (queue === null) {
      queue = new SessionQueue()
      this.queue = queue
    }

    return queue.enqueue(message, force)
  }

  /**
   * Next message waiting behind an async peer handler, or undefined
   */
  public dequeue(): unknown {
    return this.queue?.dequeue()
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

  /**
   * Lazily allocates the handshake and handoff gate state
   */
  private ensureGate(): SessionGate {
    let gate = this.gate
    if (gate === null) {
      gate = new SessionGate(this.handshake, this.handoff)
      this.gate = gate
    }

    return gate
  }
}
