import {
  AttributeKey,
  ByteBuf,
  ByteToMessageDecoder,
  EncoderError,
  type Channel,
  type DecoderOptions,
  type HandlerContext,
  type OutboundHandler,
} from '@netifyjs/netify'

import type { Handoff } from '../handoff/terms/index.ts'
import type { Handshake } from '../handshake/terms/index.ts'
import type { DirectWriter, Protocol } from '../protocol/index.ts'

/**
 * Base for a protocol's pipeline handler, decoding packets in and encoding them out
 * @class
 */
export abstract class PacketCodec<O = unknown>
  extends ByteToMessageDecoder<O>
  implements OutboundHandler
{
  /**
   * Where a channel keeps its codec
   */
  private static readonly key: AttributeKey<PacketCodec> =
    new AttributeKey<PacketCodec>('netify:protocol:codec')

  /**
   * The protocol that knows the wire format
   */
  protected readonly protocol: Protocol

  /**
   * Writes some packets straight into the outbound bytes, or null
   */
  private readonly direct: DirectWriter | null

  /**
   * Where each packet of the last decode began
   */
  private readonly starts: number[]

  /**
   * Packets the last decode produced
   */
  private produced: readonly O[]

  /**
   * @param protocol the protocol that knows the wire format
   * @param options buffering limits
   */
  protected constructor(protocol: Protocol, options: DecoderOptions = {}) {
    super(options)

    this.protocol = protocol
    this.direct = protocol.straight()
    this.starts = []
    this.produced = []
  }

  /**
   * The codec a channel was set up with, or null
   * @param channel the connection
   */
  public static on(channel: Channel): PacketCodec | null {
    return channel.attributes.get<PacketCodec>(PacketCodec.key)
  }

  /**
   * Puts itself on the channel
   * @param context its place in the pipeline
   */
  public handlerAdded(context: HandlerContext): void {
    context.channel.attributes.set<PacketCodec>(PacketCodec.key, this)
  }

  /**
   * Takes itself off the channel and hands on leftover bytes
   * @param context its place in the pipeline
   */
  public override handlerRemoved(context: HandlerContext): void {
    const attributes = context.channel.attributes
    if (attributes.get<PacketCodec>(PacketCodec.key) === this) {
      attributes.delete<PacketCodec>(PacketCodec.key)
    }

    super.handlerRemoved(context)
  }

  /**
   * Versions and features the protocol agrees on first, or null
   */
  public get handshake(): Handshake | null {
    return this.protocol.handshake
  }

  /**
   * How the protocol moves players between shards, or null
   */
  public get handoff(): Handoff | null {
    return this.protocol.handoff
  }

  /**
   * Whether a group has to wrap encoded packets for this connection
   */
  public framed(): boolean {
    return false
  }

  /**
   * What a group sends this connection for a packet it already encoded
   * @param bytes the packet as the protocol encodes it
   */
  public frame(bytes: Uint8Array): unknown {
    return bytes
  }

  /**
   * Encodes packets and lets everything else through
   * @param context where the bytes go
   * @param message anything heading out
   */
  public write(context: HandlerContext, message: unknown): void {
    if (message instanceof ByteBuf || message instanceof Uint8Array) {
      context.write(message)
      return
    }

    if (context.writesToSocket && this.stage(context, message)) return

    let bytes: Uint8Array | null
    try {
      bytes = this.protocol.encode(message)
    } catch (cause) {
      throw new EncoderError('Encoding failed', { cause })
    }

    context.write(bytes ?? message)
  }

  /**
   * Adds a decoded packet and notes where its bytes began
   * @param out where finished packets go
   * @param packet what was decoded
   * @param start reader index of its first byte
   */
  protected push(out: O[], packet: O, start: number): void {
    if (out.length === 0) this.starts.length = 0

    this.produced = out
    this.starts.push(start)
    out.push(packet)
  }

  /**
   * Moves the reader back to a packet that was decoded and not handed on
   * @param input the buffer the packet came from
   * @param message the first packet not handed on
   */
  protected override rewind(input: ByteBuf, message: O): boolean {
    const start = this.starts[this.produced.indexOf(message)]
    if (start === undefined) return false

    input.readerIndex = start
    return true
  }

  /**
   * Writes a packet straight into the channel's staging slab, false if it can't
   * @param context next to the socket
   * @param message anything heading out
   */
  private stage(context: HandlerContext, message: unknown): boolean {
    const writer = this.direct
    const room = writer === null ? -1 : writer.measure(message)
    if (writer === null || room < 0) return false

    const channel = context.channel
    const offset = channel.reserve(room)
    if (offset < 0) return false

    let taken = -1
    try {
      taken = writer.write(message, channel.stagingBuffer, offset)
    } catch (cause) {
      throw new EncoderError('Encoding failed', { cause })
    } finally {
      channel.commit(taken < 0 ? room : room - taken)
    }

    return taken >= 0
  }
}
