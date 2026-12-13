import {
  AttributeKey,
  DecoderError,
  EncoderError,
  InboundHandlerAdapter,
  PeerConnected,
  PeerDisconnected,
  ReliableMessage,
  type Channel,
  type HandlerContext,
  type ReliablePeer,
} from '@netifyjs/netify'

import { DatagramCodec } from '../datagram/index.ts'
import { Arrival } from '../dispatch/arrival/index.ts'
import { Closed, Invalid, Opened } from '../dispatch/event/index.ts'
import type { PacketType } from '../dispatch/route/index.ts'
import { Session, type SessionLink } from '../dispatch/session/index.ts'
import type { Protocol } from '../protocol/index.ts'

/**
 * Which reliable UDP lane each packet goes out on
 */
export type PacketLanes = {
  /**
   * Lane for packets not listed, 0 by default
   */
  readonly lane?: number

  /**
   * Lanes for particular packet classes
   */
  readonly lanes?: ReadonlyMap<PacketType<unknown>, number>
}

/**
 * One packet per reliable UDP message, each packet class on its own lane
 * @class
 */
export class ReliableCodec
  extends InboundHandlerAdapter
  implements SessionLink
{
  /**
   * Where each channel keeps its codec
   */
  private static readonly key: AttributeKey<ReliableCodec> =
    new AttributeKey<ReliableCodec>('netify:protocol:reliable')

  /**
   * The packets it reads and writes
   */
  private readonly protocol: Protocol

  /**
   * Lane for packets not listed
   */
  private readonly lane: number

  /**
   * Lanes for particular packet classes
   */
  private readonly lanes: ReadonlyMap<unknown, number>

  /**
   * A session for each connected peer
   */
  private readonly sessions: Map<ReliablePeer, Session>

  /**
   * Messages refused as unreadable
   */
  private refusals: number

  /**
   * @param protocol the packets it reads and writes
   * @param lanes which lane each packet goes out on
   */
  public constructor(protocol: Protocol, lanes: PacketLanes) {
    super()

    this.protocol = protocol
    this.lane = lanes.lane ?? 0
    this.lanes = lanes.lanes ?? new Map<unknown, number>()
    this.sessions = new Map<ReliablePeer, Session>()
    this.refusals = 0
  }

  /**
   * The codec on a channel, or null
   * @param channel any channel
   */
  public static on(channel: Channel): ReliableCodec | null {
    return channel.attributes.get<ReliableCodec>(ReliableCodec.key)
  }

  /**
   * Messages refused as unreadable so far, each closing its peer
   */
  public get refused(): number {
    return this.refusals
  }

  /**
   * Whether any packet class uses a dedicated lane
   */
  public get hasLanes(): boolean {
    return this.lanes.size > 0
  }

  /**
   * Default lane for unlisted packet classes
   */
  public get defaultLane(): number {
    return this.lane
  }

  /**
   * Registers itself on the channel
   * @param context the datagram channel
   */
  public handlerAdded(context: HandlerContext): void {
    context.channel.attributes.set<ReliableCodec>(ReliableCodec.key, this)
  }

  /**
   * Forgets itself on the channel
   * @param context the datagram channel
   */
  public handlerRemoved(context: HandlerContext): void {
    const attributes = context.channel.attributes
    if (attributes.get<ReliableCodec>(ReliableCodec.key) === this) {
      attributes.delete<ReliableCodec>(ReliableCodec.key)
    }
  }

  /**
   * A peer's session, made the first time it's asked for
   * @param channel the datagram channel
   * @param peer a connected peer
   */
  public session<U>(channel: Channel, peer: ReliablePeer): Session<U> {
    const known = this.sessions.get(peer)
    if (known !== undefined) return known as Session<U>

    const session = Session.peer<U>(
      channel,
      peer,
      this,
      this.protocol.handshake,
      this.protocol.handoff,
      this.protocol,
    )
    this.sessions.set(peer, session)
    return session
  }

  /**
   * Reads the packet in a message, hanging up on a peer that sends junk
   * @param context the datagram channel
   * @param message a reliable message, or anything else
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (!(message instanceof ReliableMessage)) {
      context.fireChannelRead(message)
      return
    }

    const content = message.content
    const start = content.readerIndex
    const size = content.readableBytes
    let packet: object
    try {
      packet = DatagramCodec.packet(this.protocol, content)
    } catch (error) {
      if (!(error instanceof DecoderError)) {
        this.protocol.clearFailurePolicy()
        throw error
      }

      this.refusals += 1
      if (!this.protocol.handlesInvalid) {
        this.protocol.clearFailurePolicy()
        message.peer.close()
        return
      }

      const session = this.sessions.get(message.peer)
      if (session === undefined || session.waiting) {
        this.protocol.clearFailurePolicy()
        message.peer.close()
        return
      }

      const from = content.arrayOffset + start
      const to = from + size
      const policy = this.protocol.policyFor(
        content.array.subarray(from, to),
        true,
      )
      if (policy.action === 'close') {
        message.peer.close()
        return
      }

      const count = session.recordInvalid()
      if (policy.action === 'emit') {
        context.fireChannelRead(
          Arrival.of(
            session,
            Invalid.of(error, content.array.slice(from, to), count),
          ),
        )
      }

      if (policy.maxPerSession > 0 && count >= policy.maxPerSession) {
        message.peer.close()
      }

      return
    }

    const session = this.session<unknown>(context.channel, message.peer)
    context.fireChannelRead(Arrival.of(session, packet))
  }

  /**
   * Turns peers joining and leaving into Opened and Closed for their sessions
   * @param context the datagram channel
   * @param event a peer event, or anything else
   */
  public override userEventTriggered(
    context: HandlerContext,
    event: unknown,
  ): void {
    if (event instanceof PeerConnected) {
      const session = this.session<unknown>(context.channel, event.peer)
      context.fireChannelRead(Arrival.of(session, Opened.now()))
    }

    if (event instanceof PeerDisconnected) {
      const session = this.sessions.get(event.peer)
      if (session !== undefined) {
        this.sessions.delete(event.peer)
        session.end()
        context.fireChannelRead(Arrival.of(session, Closed.now()))
      }
    }

    context.fireUserEventTriggered(event)
  }

  /**
   * Lane a packet class goes out on
   * @param type packet constructor
   */
  public laneForType(type: unknown): number {
    return this.lanes.get(type) ?? this.lane
  }

  /**
   * Lane a packet goes out on
   * @param packet what's sent
   */
  public laneOf(packet: unknown): number {
    const type: unknown =
      typeof packet === 'object' && packet !== null ? packet.constructor : null
    return this.laneForType(type)
  }

  /**
   * Sends a packet to a session's peer on the packet's lane
   * @param session who it's for
   * @param packet what's sent
   * @param bytes the packet already encoded, or null
   */
  public deliver(
    session: Session,
    packet: unknown,
    bytes: Uint8Array | null,
  ): void {
    const peer = session.peer
    if (peer === null) throw new Error('Session has no peer')

    const encoded = bytes ?? this.protocol.encode(packet)
    if (encoded === null) throw new EncoderError('Packet is unknown')

    peer.send(this.laneOf(packet), encoded)
  }
}
