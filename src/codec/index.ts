import {
  ByteBuf,
  ByteToMessageDecoder,
  EncoderError,
  type DecoderOptions,
  type HandlerContext,
} from '@netifyjs/netify'

import type { DirectWriter, Protocol } from '../protocol/index.ts'

/**
 * Base for a protocol's pipeline handler, with the outbound half done
 * @class
 */
export abstract class PacketCodec<O = unknown> extends ByteToMessageDecoder<O> {
  /**
   * The protocol that knows the wire format
   */
  private readonly speaks: Protocol

  /**
   * Writes some packets straight into the outbound bytes, or null
   */
  private readonly straight: DirectWriter | null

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

    this.speaks = protocol
    this.straight = protocol.straight()
    this.starts = []
    this.produced = []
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
   * Encodes packets and lets everything else through
   * @param context where the bytes go
   * @param message anything heading out
   */
  public write(context: HandlerContext, message: unknown): Promise<void> {
    let bytes: Uint8Array | null
    try {
      bytes = this.speaks.encode(message)
    } catch (cause) {
      return Promise.reject(new EncoderError('Encoding failed', { cause }))
    }

    return context.write(bytes === null ? message : ByteBuf.wrap(bytes))
  }

  /**
   * Encodes and writes without a promise, false for other messages
   * @param context where the bytes go
   * @param message anything heading out
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    if (message instanceof ByteBuf) return PacketCodec.pass(context, message)
    if (this.direct(context, message)) return true

    let bytes: Uint8Array | null
    try {
      bytes = this.speaks.encode(message)
    } catch (cause) {
      throw new EncoderError('Encoding failed', { cause })
    }

    if (bytes === null) return false
    PacketCodec.put(context, bytes)

    return true
  }

  /**
   * Lets the protocol write a packet straight into the outbound bytes, or false
   * @param context where the bytes go
   * @param message anything heading out
   */
  private direct(context: HandlerContext, message: unknown): boolean {
    const writer = this.straight
    const room = writer === null ? -1 : writer.measure(message)
    if (writer === null || room < 0 || !context.writesToSocket) return false

    const channel = context.channel
    const offset = channel.reserve(room)
    if (offset < 0) return false

    let taken = -1
    try {
      taken = writer.write(message, channel.stagingBuffer, offset)
    } finally {
      channel.commitStaged(taken < 0 ? room : room - taken)
    }

    return taken >= 0
  }

  /**
   * Writes encoded bytes without a promise
   * @param context where the bytes go
   * @param bytes one or more whole frames
   */
  protected static put(context: HandlerContext, bytes: Uint8Array): void {
    if (
      context.writesToSocket &&
      PacketCodec.stage(context, bytes, 0, bytes.length)
    ) {
      return
    }

    context.writeSync(ByteBuf.wrap(bytes))
  }

  /**
   * Writes a buffer of encoded bytes straight to the socket, false if a handler has to see it
   * @param context where the bytes go
   * @param frame one or more whole frames
   */
  protected static pass(context: HandlerContext, frame: ByteBuf): boolean {
    return (
      context.writesToSocket &&
      PacketCodec.stage(
        context,
        frame.array,
        frame.arrayOffset + frame.readerIndex,
        frame.readableBytes,
      )
    )
  }

  /**
   * Copies bytes into the connection's outbound buffer, false if they don't fit
   * @param context where the bytes go
   * @param source array the bytes live in
   * @param start where they begin
   * @param size how many there are
   */
  private static stage(
    context: HandlerContext,
    source: Uint8Array,
    start: number,
    size: number,
  ): boolean {
    const channel = context.channel
    const offset = channel.reserve(size)
    if (offset < 0) return false

    ByteBuf.copyBytes(source, start, channel.stagingBuffer, offset, size)
    channel.commitStaged()

    return true
  }
}
