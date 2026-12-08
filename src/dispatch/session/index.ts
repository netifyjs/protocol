import {
  AttributeKey,
  type Channel,
  type PacketAddress,
  type ReliablePeer,
} from '@netifyjs/netify'

import { PacketCodec } from '../../codec/index.ts'
import type { Handoff } from '../../handoff/terms/index.ts'
import type { Handshake } from '../../handshake/terms/index.ts'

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
   * Where each channel keeps its session
   */
  private static readonly key: AttributeKey<Session> =
    new AttributeKey<Session>('netify:protocol:session')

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
   * When each rate limit on this session frees up again, in ms
   */
  public readonly meters: number[]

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
   * Sends for UDP sessions, or null for channels
   */
  private readonly link: SessionLink | null

  /**
   * Settles closed for peers
   */
  private readonly ending: PromiseWithResolvers<undefined> | null

  /**
   * Starts with nobody logged in
   * @param channel the channel underneath
   * @param peer the reliable UDP peer, or null
   * @param address the plain UDP sender, or null
   * @param link what sends for UDP sessions, or null
   * @param handshake terms to agree on first, or null
   * @param handoff how players move between shards, or null
   */
  private constructor(
    channel: Channel,
    peer: ReliablePeer | null,
    address: PacketAddress | null,
    link: SessionLink | null,
    handshake: Handshake | null,
    handoff: Handoff | null,
  ) {
    this.channel = channel
    this.peer = peer
    this.address = address
    this.link = link
    this.handshake = handshake
    this.handoff = handoff
    this.meters = []
    this.user = null
    this.agreed = null
    this.extras = new Set<string>()
    this.turned = false
    this.leaving = false
    this.claiming = false
    this.gone = false
    this.ending = peer === null ? null : Promise.withResolvers<undefined>()
    this.closed =
      this.ending?.promise ??
      (address === null ? channel.closed : Promise.resolve())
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
    )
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
   */
  public static peer<U>(
    channel: Channel,
    peer: ReliablePeer,
    link: SessionLink,
    handshake: Handshake | null,
    handoff: Handoff | null = null,
  ): Session<U> {
    return new Session<U>(channel, peer, null, link, handshake, handoff)
  }

  /**
   * A session for one plain UDP packet, replies go back to its sender
   * @param channel the shared datagram channel
   * @param address who sent it
   * @param link what sends the replies
   */
  public static sender<U>(
    channel: Channel,
    address: PacketAddress,
    link: SessionLink,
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

    return new Session<U>(channel, null, copy, link, null, null)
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
  }

  /**
   * Clears the in-flight handoff arrival flag
   */
  public finishArrival(): void {
    this.claiming = false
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
    if (this.link === null) this.channel.writeAndFlush(packet)
    else this.link.deliver(this, packet, null)
  }

  /**
   * Marks the player as heading to another shard
   */
  public leave(): void {
    this.leaving = true
  }

  /**
   * Sends the logged in player to another shard with their state
   * @param shard where they go
   */
  public move(shard: number): Promise<void> {
    const handoff = this.handoff
    if (handoff === null) throw new Error('Protocol is not sharded')
    if (this.user === null) throw new Error('Session has no user')

    const move = handoff.depart(shard, this.user)

    this.leave()
    this.send(move)
    return this.close()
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
    this.ending?.resolve(undefined)
  }
}
