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

import { DatagramCodec } from '../../datagram/index.ts'
import { Kept } from '../../../control/kept/index.ts'
import { ControlPackets } from '../../../control/packets/index.ts'
import { Arrival } from '../../../session/arrival/index.ts'
import {
  Closed,
  Dropped,
  Invalid,
  Opened,
} from '../../../session/event/index.ts'
import { Session, type SessionLink } from '../../../session/client/index.ts'
import { LaneError } from '../../../session/resume/error/index.ts'
import { LaneModes } from '../../../session/resume/lanes/index.ts'
import type { Protocol } from '../../index.ts'
import type { PacketLanes } from '../lanes/index.ts'
import { ByteCopy } from '../../../format/bytes/copy/index.ts'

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
   * Whether the protocol brings sessions back
   */
  private readonly carries: boolean

  /**
   * Whether packets on the default lane can arrive late or not at all
   */
  private strays: boolean

  /**
   * Hears about each new peer's session, or null
   */
  private greeter: ((session: Session) => void) | null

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
    this.carries = protocol.resume !== null
    this.strays = false
    this.greeter = null
  }

  /**
   * The codec on a channel, or null
   * @param channel any channel
   */
  public static on(channel: Channel): ReliableCodec | null {
    return channel.attributes.get<ReliableCodec>(ReliableCodec.key)
  }

  /**
   * The packets it reads and writes
   */
  public get wire(): Protocol {
    return this.protocol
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
   * Hears about each new peer's session
   * @param greeter called with the session
   */
  public greets(greeter: (session: Session) => void): void {
    this.greeter = greeter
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
    this.strays = LaneModes.of(peer, this.lane) !== 'counted'
    this.greeter?.(session)
    return session
  }

  /**
   * A peer's session, or null before there is one
   * @param peer a connected peer
   */
  public known<U>(peer: ReliablePeer): Session<U> | null {
    return (this.sessions.get(peer) as Session<U> | undefined) ?? null
  }

  /**
   * Hands a peer's later packets to another session
   * @param peer a connected peer
   * @param session session that takes over
   */
  public assign(peer: ReliablePeer, session: Session): void {
    if (this.sessions.has(peer)) this.sessions.set(peer, session)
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
    let envelope: object | null = null
    try {
      packet = DatagramCodec.packet(this.protocol, content)
      envelope = packet
      if (this.carries) {
        const carrier = this.sessions.get(message.peer)?.internals.carrier
        const inner = carrier?.receive(message.lane, packet)
        if (inner === null) return

        packet = inner ?? packet
      }
    } catch (error) {
      if (!(error instanceof DecoderError)) throw error

      const from = content.arrayOffset + start
      const raw =
        envelope instanceof Kept
          ? envelope.body
          : content.array.subarray(from, from + size)
      this.refuse(context, message, error, raw, envelope !== null)
      return
    }

    const session = this.session<unknown>(context.channel, message.peer)
    context.fireChannelRead(Arrival.of(session, packet, message.lane))
  }

  /**
   * Applies the invalid packet policy to a message
   * @param context the datagram channel
   * @param message message that couldn't be read
   * @param error what was wrong with it
   * @param raw bytes of the bad packet
   * @param whole whether only the packet inside was bad
   */
  private refuse(
    context: HandlerContext,
    message: ReliableMessage,
    error: DecoderError,
    raw: Uint8Array,
    whole: boolean,
  ): void {
    this.refusals += 1

    const session = this.sessions.get(message.peer)
    if (
      !this.protocol.handlesInvalid ||
      session === undefined ||
      session.waiting ||
      error instanceof LaneError
    ) {
      this.hangUp(context, message.peer, error)
      return
    }

    const policy = this.protocol.policyFor(error, raw, true)
    const { carrier } = session.internals
    if (
      policy.action === 'close' ||
      (!whole && carrier?.skip(message.lane) === false)
    ) {
      this.hangUp(context, message.peer, error)
      return
    }

    const count = session.internals.recordInvalid()
    if (policy.action === 'emit') {
      context.fireChannelRead(
        Arrival.of(
          session,
          Invalid.of(error, ByteCopy.of(raw), count),
          message.lane,
        ),
      )
    } else if (this.carries && carrier === null) {
      context.fireChannelRead(
        Arrival.of(session, Invalid.dropped(error, count), message.lane),
      )
    }

    if (policy.maxPerSession > 0 && count >= policy.maxPerSession) {
      this.hangUp(context, message.peer, error)
    }
  }

  /**
   * Hangs up on a peer that sent junk, for good
   * @param context the datagram channel
   * @param peer peer that sent it
   * @param error what was wrong with it
   */
  private hangUp(
    context: HandlerContext,
    peer: ReliablePeer,
    error: DecoderError,
  ): void {
    this.sessions.get(peer)?.internals.carrier?.end()
    peer.close()
    if (this.protocol.role === 'client') {
      context.fireExceptionCaught(error)
    }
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

        const { carrier } = session.internals
        carrier?.detach()
        if (carrier?.canWait === true) {
          context.fireChannelRead(Arrival.of(session, Dropped.now()))
        } else {
          session.internals.end()
          context.fireChannelRead(Arrival.of(session, Closed.now()))
        }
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

    const lane =
      this.strays &&
      typeof packet === 'object' &&
      packet !== null &&
      ControlPackets.isLocal(packet)
        ? LaneModes.control(peer, this.lane)
        : this.laneOf(packet)
    peer.send(lane, encoded)
  }
}
