import {
  AttributeKey,
  type Channel,
  type PacketAddress,
  type ReliablePeer,
} from '@netifyjs/netify'

import { PacketCodec } from '../../codec/index.ts'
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
   */
  private constructor(
    channel: Channel,
    peer: ReliablePeer | null,
    address: PacketAddress | null,
    link: SessionLink | null,
    handshake: Handshake | null,
  ) {
    this.channel = channel
    this.peer = peer
    this.address = address
    this.link = link
    this.handshake = handshake
    this.user = null
    this.agreed = null
    this.extras = new Set<string>()
    this.turned = false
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

    const handshake = PacketCodec.on(channel)?.handshake ?? null
    const session = new Session<U>(channel, null, null, null, handshake)
    channel.attributes.set<Session>(Session.key, session)
    return session
  }

  /**
   * A session for one reliable UDP peer
   * @param channel the shared datagram channel
   * @param peer the peer
   * @param link what sends its packets
   * @param handshake terms to agree on first, or null
   */
  public static peer<U>(
    channel: Channel,
    peer: ReliablePeer,
    link: SessionLink,
    handshake: Handshake | null,
  ): Session<U> {
    return new Session<U>(channel, peer, null, link, handshake)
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

    return new Session<U>(channel, null, copy, link, null)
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
    this.ending?.resolve(undefined)
  }
}
