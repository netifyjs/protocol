import {
  ByteBuf,
  DatagramPacket,
  DecoderError,
  DuplexHandlerAdapter,
  EncoderError,
  type Channel,
  type HandlerContext,
  type PacketAddress,
} from '@netifyjs/netify'

import { Arrival } from '../dispatch/arrival/index.ts'
import { Session, type SessionLink } from '../dispatch/session/index.ts'
import type { Protocol } from '../protocol/index.ts'

/**
 * One packet per UDP datagram, replies going back to each sender
 * @class
 */
export class DatagramCodec extends DuplexHandlerAdapter implements SessionLink {
  /**
   * The packets it reads and writes
   */
  private readonly protocol: Protocol

  /**
   * Datagrams dropped as unreadable
   */
  private refusals: number

  /**
   * @param protocol the packets it reads and writes
   */
  public constructor(protocol: Protocol) {
    super()

    this.protocol = protocol
    this.refusals = 0
  }

  /**
   * Datagrams dropped as unreadable so far
   */
  public get refused(): number {
    return this.refusals
  }

  /**
   * The one packet a datagram holds
   * @param protocol the packets it can be
   * @param content the datagram's bytes
   */
  public static packet(protocol: Protocol, content: ByteBuf): object {
    let packet: object | null
    try {
      packet = protocol.decode(content)
    } catch (error) {
      if (error instanceof DecoderError) throw error

      throw new DecoderError('Decoding failed', { cause: error })
    }

    if (packet === null) throw new DecoderError('Packet is incomplete')
    if (content.readableBytes > 0) {
      throw new DecoderError('Datagram has bytes left over')
    }

    return packet
  }

  /**
   * A session that sends to an address, for talking first
   * @param channel the datagram channel
   * @param address who to send to
   */
  public to<U>(channel: Channel, address: PacketAddress): Session<U> {
    return Session.sender<U>(channel, address, this, this.protocol)
  }

  /**
   * Reads the packet in a datagram, dropping it if it doesn't read cleanly
   * @param context the datagram channel
   * @param message a datagram, or anything else
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (!(message instanceof DatagramPacket)) {
      context.fireChannelRead(message)
      return
    }

    const sender = message.sender
    if (sender === null) {
      this.refusals += 1
      return
    }

    let packet: object
    try {
      packet = DatagramCodec.packet(this.protocol, message.content)
    } catch (error) {
      this.protocol.clearFailurePolicy()
      if (!(error instanceof DecoderError)) throw error

      this.refusals += 1
      return
    }

    const session = Session.sender<unknown>(
      context.channel,
      sender,
      this,
      this.protocol,
    )
    context.fireChannelRead(Arrival.of(session, packet))
  }

  /**
   * Encodes a packet for a connected socket, passing datagrams and bytes on
   * @param context the datagram channel
   * @param message a packet, a datagram or bytes
   */
  public override write(context: HandlerContext, message: unknown): void {
    if (
      message instanceof DatagramPacket ||
      message instanceof ByteBuf ||
      message instanceof Uint8Array
    ) {
      context.write(message)
      return
    }

    context.write(new DatagramPacket(this.encoded(message, null)))
  }

  /**
   * Sends a packet to a session's address
   * @param session who it's for
   * @param packet what's sent
   * @param bytes the packet already encoded, or null
   */
  public deliver(
    session: Session,
    packet: unknown,
    bytes: Uint8Array | null,
  ): void {
    if (session.address === null) throw new Error('Session has no address')

    session.channel.writeAndFlush(
      new DatagramPacket(this.encoded(packet, bytes), session.address),
    )
  }

  /**
   * A packet's bytes
   * @param packet what's sent
   * @param bytes the packet already encoded, or null
   */
  private encoded(packet: unknown, bytes: Uint8Array | null): Uint8Array {
    const encoded = bytes ?? this.protocol.encode(packet)
    if (encoded === null) throw new EncoderError('Packet is unknown')

    return encoded
  }
}
