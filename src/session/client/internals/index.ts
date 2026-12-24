import {
  ProxyProtocolHandler,
  type HandlerContext,
  type ProxyAddress,
} from '@netifyjs/netify'

import { PacketCodec } from '../../../protocol/codec/index.ts'
import type { Handoff } from '../../../shards/handoff/terms/index.ts'
import type { Move, RpcReply } from '../../../control/index.ts'
import type { Handshake } from '../../handshake/terms/index.ts'
import type { ResumeCarrier } from '../../resume/carrier/index.ts'
import type { SessionRecord } from '../../resume/record/index.ts'
import { resumeFeature } from '../../resume/feature/index.ts'
import { syncFeature } from '../../../sync/feature/index.ts'
import type { Sightline } from '../../../sync/world/sightline/index.ts'
import type { AskOptions } from '../../rpc/terms/index.ts'
import { SessionGate } from '../gate/index.ts'
import { SessionGroups } from '../groups/index.ts'
import type { HoldSlot } from '../hold/index.ts'
import type { SessionLink } from '../link/index.ts'
import type { GroupMembership } from '../membership/index.ts'
import type { SessionOutbound } from '../outbound/index.ts'
import { SessionQueue } from '../queue/index.ts'
import { SessionRpc } from '../rpc/index.ts'
import type { Session } from '../session/index.ts'

/**
 * What the library keeps track of for one session
 * @class
 */
export class SessionInternals {
  /**
   * Versions and features to agree on first, or null
   */
  public readonly handshake: Handshake | null

  /**
   * How players move between shards, or null
   */
  public readonly handoff: Handoff | null

  /**
   * Settles closed for peers and resumable sessions, or null
   */
  public readonly ending: PromiseWithResolvers<undefined> | null

  /**
   * Whether handshake, arrival or departure intercepts normal packet dispatch
   */
  public gated: boolean

  /**
   * Whether a peer or resumable session has ended
   */
  public gone: boolean

  /**
   * Whether the client still has to say which session it wants
   */
  public settling: boolean

  /**
   * Whether another shard is being asked for the session
   */
  public searching: boolean

  /**
   * What takes the session to its next connection, or null
   */
  public carrier: ResumeCarrier | null

  /**
   * Whether the client can show entities
   */
  public syncs: boolean

  /**
   * Newest input that was applied, or 0
   */
  public turn: number

  /**
   * What the player sees of a world, or null
   */
  public viewer: Sightline | null

  /**
   * Views started on this session
   */
  private views: number

  /**
   * Numbered frames sent so far
   */
  private frames: number

  /**
   * Number requests to the client carry on from
   */
  private call: number

  /**
   * Handshake and handoff state, or null
   */
  public gate: SessionGate | null

  /**
   * Reusable async settlement slot for stream reads, or null
   */
  public holdSlot: HoldSlot | null

  /**
   * Invalid packets received so far
   */
  public invalidHits: number

  /**
   * The session all this belongs to
   */
  private readonly session: Session

  /**
   * Sends for UDP sessions, or null for channels
   */
  private link: SessionLink | null

  /**
   * Direct outbound writer for stream channels, or null
   */
  private readonly outbound: SessionOutbound | null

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
   * Whether the Closed lifecycle event has already been emitted
   */
  private closedEmitted: boolean

  /**
   * Peer arrival serialisation queue, or null
   */
  private queue: SessionQueue | null

  /**
   * Pending RPC tracker, or null
   */
  private rpc: SessionRpc | null

  /**
   * Group membership cleanup tracker, or null
   */
  private groups: SessionGroups | null

  /**
   * @param session the session all this belongs to
   * @param link what sends for UDP sessions, or null
   * @param outbound direct writer for stream channels, or null
   * @param handshake terms to agree on first, or null
   * @param handoff how players move between shards, or null
   * @param resumes whether the protocol brings sessions back
   */
  public constructor(
    session: Session,
    link: SessionLink | null,
    outbound: SessionOutbound | null,
    handshake: Handshake | null,
    handoff: Handoff | null,
    resumes: boolean,
  ) {
    this.session = session
    this.link = link
    this.outbound = outbound
    this.handshake = handshake
    this.handoff = handoff
    this.ending =
      session.peer === null && !resumes
        ? null
        : Promise.withResolvers<undefined>()
    this.gated = handshake !== null || resumes
    this.gone = false
    this.settling = resumes
    this.searching = false
    this.carrier = null
    this.syncs = true
    this.turn = 0
    this.viewer = null
    this.views = 0
    this.frames = 0
    this.call = 0
    this.gate =
      handshake !== null || handoff !== null
        ? new SessionGate(handshake, handoff)
        : null
    this.holdSlot = null
    this.invalidHits = 0
    this.meterOwner = null
    this.meterSlots = null
    this.otherMeters = null
    this.closedEmitted = false
    this.queue = null
    this.rpc = null
    this.groups = null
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
   * Address the player connects from, through a proxy or not
   */
  public get origin(): string {
    const { peer, address, channel } = this.session
    const direct = peer?.address ?? address
    if (direct !== null) return direct.hostname

    const proxied = channel.attributes.get<ProxyAddress>(
      ProxyProtocolHandler.address,
    )
    return proxied?.sourceAddress === undefined || proxied.sourceAddress === ''
      ? channel.remoteAddress
      : proxied.sourceAddress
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
    if (!features.includes(resumeFeature)) this.settling = false
    this.syncs = features.includes(syncFeature)
    this.regate(this.ensureGate().agree(version, features))
    if (this.link === null) PacketCodec.on(this.session.channel)?.markReady()
  }

  /**
   * Lets the session outlive its connection
   * @param carrier what takes it to the next one
   */
  public carry(carrier: ResumeCarrier): void {
    this.settling = false
    this.carrier = carrier
    this.link = carrier
    this.gated = true
  }

  /**
   * Views of a world so far
   */
  public get viewCount(): number {
    return this.views
  }

  /**
   * Number of the last request to the client
   */
  public get lastCall(): number {
    return this.rpc?.last ?? this.call
  }

  /**
   * Carries on counting from an earlier server
   * @param record the session it kept
   */
  public continue(record: SessionRecord): void {
    this.turn = record.turn
    this.views = record.views
    this.call = record.call
  }

  /**
   * Extras both ends agreed on, the library's own included
   */
  public get agreements(): readonly string[] {
    const features = [...this.session.features]
    if (this.syncs) features.push(syncFeature)

    return features.sort()
  }

  /**
   * Whether another connection agreed on the same things
   * @param version what it speaks, or null
   * @param features extras it supports
   */
  public matches(version: number | null, features: readonly string[]): boolean {
    const own = this.agreements
    return (
      this.session.version === version &&
      own.length === features.length &&
      own.every(
        (feature: string, index: number): boolean =>
          features[index] === feature,
      )
    )
  }

  /**
   * Has a running handler report on the new connection
   * @param context the new connection
   */
  public rehold(context: HandlerContext): void {
    if (this.holdSlot?.busy === true) this.holdSlot.context = context
  }

  /**
   * Switches to another view and returns its number
   * @param viewer the view, or null
   */
  public view(viewer: Sightline | null): number {
    this.viewer = viewer
    this.views += 1
    return this.views
  }

  /**
   * Numbers a frame, carrying on across views
   */
  public nextFrame(): number {
    this.frames += 1
    return this.frames
  }

  /**
   * Marks a handoff arrival claim as running
   */
  public beginArrival(): void {
    this.regate(this.ensureGate().beginArrival())
  }

  /**
   * Clears the in-flight handoff arrival flag
   */
  public finishArrival(): void {
    this.regate(this.ensureGate().finishArrival())
  }

  /**
   * Marks the handshake as failed
   */
  public refuse(): void {
    this.ensureGate().refuse()
  }

  /**
   * Marks the player as heading to another shard
   */
  public leave(): void {
    this.regate(this.ensureGate().leave())
  }

  /**
   * Shows a packet to whoever watches the protocol
   * @param packet what's sent, or null
   * @param bytes the packet already encoded, or null
   */
  public show(packet: unknown, bytes: Uint8Array | null): void {
    for (const watcher of this.session.protocol?.watchers ?? []) {
      watcher.sent(
        packet,
        bytes,
        1,
        (session: Session): boolean => session === this.session,
      )
    }
  }

  /**
   * Sends a packet that has already been encoded and validated for the wire
   * @param packet packet instance for framed or reliable links
   * @param encoded pre-encoded wire bytes
   */
  public sendEncoded(packet: unknown, encoded: Uint8Array): void {
    if (!this.session.active) return
    if ((this.session.protocol?.watchers ?? null) !== null) {
      this.show(packet, encoded)
    }

    if (this.link !== null) {
      this.link.deliver(this.session, packet, encoded)
      return
    }

    this.outbound?.sendEncoded(packet, encoded)
  }

  /**
   * Cached sole outbound codec for direct writes, or null
   */
  public get directOutbound(): PacketCodec | null {
    return this.outbound?.resolveDirectCodec() ?? null
  }

  /**
   * Settles a pending ask call with an incoming RPC reply
   * @param reply correlation envelope from the peer
   */
  public settleRpc(reply: RpcReply): void {
    this.rpc?.settle(this.session, reply)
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

    groups.track(this.session, group)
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

    if (force) return queue.enqueue(message, Number.POSITIVE_INFINITY)

    const limit =
      this.handshake?.role === 'client'
        ? SessionQueue.clientLimit
        : SessionQueue.limit
    return queue.enqueue(message, limit + (this.carrier?.room ?? 0))
  }

  /**
   * Next message waiting behind an async peer handler, or undefined
   */
  public dequeue(): unknown {
    return this.queue?.dequeue()
  }

  /**
   * Marks a peer's session as gone
   */
  public end(): void {
    if (this.gone) return

    this.gone = true
    this.carrier?.end()
    this.abortPending('Session closed')
    this.ending?.resolve(undefined)
  }

  /**
   * Sends a request packet and waits for the peer's correlated reply
   * @param packet request packet to send
   * @param options per-call timeout and abort signal
   */
  public ask<R>(packet: object, options: AskOptions): Promise<R> {
    let rpc = this.rpc
    if (rpc === null) {
      rpc = new SessionRpc(this.call)
      this.rpc = rpc
    }

    return rpc.ask<R>(this.session, packet, options)
  }

  /**
   * Starts a move to another shard
   * @param shard where they go
   */
  public depart(shard: number): Move {
    const move = this.ensureGate().depart<unknown>(this.session, shard)
    this.gated = true
    return move
  }

  /**
   * Works out whether packets need a closer look
   * @param held whether the gate wants one
   */
  private regate(held: boolean): void {
    this.gated = held || this.settling || this.carrier !== null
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
