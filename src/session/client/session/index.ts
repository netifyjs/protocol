import {
  AttributeKey,
  AttributeMap,
  type Channel,
  type PacketAddress,
  type ReliablePeer,
} from '@netifyjs/netify'

import { PacketCodec } from '../../../protocol/codec/index.ts'
import type { Handoff } from '../../../shards/handoff/terms/index.ts'
import type { Handshake } from '../../handshake/terms/index.ts'
import type { Protocol } from '../../../protocol/index.ts'
import type { AskOptions } from '../../rpc/terms/index.ts'
import type { ResumeCarrier } from '../../resume/carrier/index.ts'
import { SessionGate } from '../gate/index.ts'
import { SessionInternals } from '../internals/index.ts'
import type { SessionLink } from '../link/index.ts'
import { SessionOutbound } from '../outbound/index.ts'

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
   * Wire protocol attached to this session, or null
   */
  public readonly protocol: Protocol | null

  /**
   * Channel in use now
   */
  private currentChannel: Channel

  /**
   * Reliable UDP peer in use now, or null
   */
  private currentPeer: ReliablePeer | null

  /**
   * Sends for UDP and resumable sessions, or null for channels
   */
  private link: SessionLink | null

  /**
   * Whether the session can end apart from its channel
   */
  private standing: boolean

  /**
   * Direct outbound writer for stream channels, or null
   */
  private readonly outbound: SessionOutbound | null

  /**
   * What the library keeps track of here, or null
   */
  private tracked: SessionInternals | null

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
    const resumes = address === null && (protocol?.resume ?? null) !== null

    this.currentChannel = channel
    this.currentPeer = peer
    this.address = address
    this.protocol = protocol
    this.user = null
    this.bag = null
    this.link = link
    this.standing = peer !== null
    this.outbound = link === null ? new SessionOutbound(channel) : null
    this.tracked =
      address === null
        ? new SessionInternals(
            this,
            link,
            this.outbound,
            handshake,
            handoff,
            resumes,
          )
        : null
    this.closed =
      this.tracked?.ending?.promise ??
      (address === null ? channel.closed : Session.resolved)

    if (resumes && peer === null) this.endWith(channel)
  }

  /**
   * The session a channel already has, or null
   * @param channel the connection to look on
   */
  public static on<U>(channel: Channel): Session<U> | null {
    return channel.attributes.get<Session>(Session.key) as Session<U> | null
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
    if (codec !== null) {
      session.internals.invalidHits = codec.bindInvalid(session.internals)
    }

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
   * Hands a session's connection to another one
   * @param first session to move
   * @param second session on the new connection
   */
  public static swap(first: Session, second: Session): void {
    const channel = first.currentChannel
    const peer = first.currentPeer
    first.currentChannel = second.currentChannel
    first.currentPeer = second.currentPeer
    second.currentChannel = channel
    second.currentPeer = peer
    if (peer !== null) return

    for (const session of [first, second]) {
      session.channel.attributes.set<Session>(Session.key, session)
    }
  }

  /**
   * The channel underneath, shared by every peer on UDP
   */
  public get channel(): Channel {
    return this.currentChannel
  }

  /**
   * The reliable UDP peer, or null
   */
  public get peer(): ReliablePeer | null {
    return this.currentPeer
  }

  /**
   * Lets the session outlive its connection
   * @param carrier what takes it to the next one
   */
  public carry(carrier: ResumeCarrier): void {
    this.link = carrier
    this.standing = true
    this.internals.carry(carrier)
  }

  /**
   * What the library keeps track of here
   */
  public get internals(): SessionInternals {
    let tracked = this.tracked
    if (tracked === null) {
      tracked = new SessionInternals(
        this,
        this.link,
        this.outbound,
        null,
        null,
        false,
      )
      this.tracked = tracked
    }

    return tracked
  }

  /**
   * Version both ends agreed on, or null
   */
  public get version(): number | null {
    return this.tracked?.gate?.version ?? null
  }

  /**
   * Features both ends agreed on
   */
  public get features(): ReadonlySet<string> {
    return this.tracked?.gate?.features ?? SessionGate.noExtras
  }

  /**
   * Whether both ends agreed on a feature
   * @param feature feature name to check
   */
  public has(feature: string): boolean {
    return this.tracked?.gate?.has(feature) ?? false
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
    return this.tracked?.gate?.waiting ?? false
  }

  /**
   * Whether the player is heading to another shard
   */
  public get moving(): boolean {
    return this.tracked?.gate?.moving ?? false
  }

  /**
   * Whether a handoff arrival claim is in flight
   */
  public get arriving(): boolean {
    return this.tracked?.gate?.arriving ?? false
  }

  /**
   * Whether the session is still going, dropped or not
   */
  public get active(): boolean {
    return this.standing
      ? this.tracked?.gone !== true
      : this.currentChannel.isActive
  }

  /**
   * Whether the player dropped and may still come back
   */
  public get dropped(): boolean {
    const carrier = this.tracked?.carrier ?? null
    return carrier !== null && this.active && !carrier.isAttached
  }

  /**
   * Whether anyone watches the packets go out
   */
  private get isWatched(): boolean {
    return this.protocol !== null && this.protocol.watchers !== null
  }

  /**
   * Sends a packet, flushing at the end of the read or turn on streams
   * @param packet anything the protocol knows how to encode
   */
  public send(packet: unknown): void {
    if (!this.active) return
    if (this.isWatched) this.internals.show(packet, null)

    const link = this.link
    if (link !== null) {
      link.deliver(this, packet, null)
      return
    }

    this.outbound?.send(packet)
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

    if (this.isWatched) {
      for (const packet of packets) this.internals.show(packet, null)
    }

    const link = this.link
    if (link !== null) {
      SessionOutbound.deliverMany(this, link, packets)
      return
    }

    this.outbound?.sendMany(packets)
  }

  /**
   * Sends a request packet and waits for the peer's correlated reply
   * @param packet request packet to send
   * @param options per-call timeout and abort signal
   */
  public ask<R>(packet: object, options: AskOptions = {}): Promise<R> {
    return this.internals.ask<R>(packet, options)
  }

  /**
   * Sends the logged in player to another shard with their state
   * @param shard where they go
   */
  public move(shard: number): Promise<void> {
    this.send(this.internals.depart(shard))
    return this.close()
  }

  /**
   * Hangs up once what's queued has gone out
   */
  public close(): Promise<void> {
    const carrier = this.tracked?.carrier ?? null
    if (carrier !== null) {
      if (!carrier.isAttached) {
        carrier.expire()
        return this.closed
      }

      carrier.end()
    }

    if (this.peer !== null) this.peer.close()
    else if (this.address === null) return this.channel.close()

    return this.closed
  }

  /**
   * Ends a session without a carrier along with its channel
   * @param channel the channel underneath
   */
  private endWith(channel: Channel): void {
    void channel.closed.then((): void => {
      if (this.internals.carrier === null) this.internals.end()
    })
  }
}
