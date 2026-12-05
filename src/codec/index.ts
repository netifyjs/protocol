import {
  ByteBuf,
  ByteToMessageDecoder,
  EncoderError,
  QueueFullError,
  type DecoderOptions,
  type HandlerContext,
} from '@netifyjs/netify'

import type { DirectWriter, Protocol } from '../protocol/index.ts'
import { TunnelOutlet } from '../scale/outlet/index.ts'

/**
 * Takes encoded bytes written straight into its room
 */
export type Staging = {
  /**
   * Where reserved bytes get written
   */
  readonly stagingBuffer: Uint8Array

  /**
   * Makes room and gives where it starts, or -1
   * @param size bytes to make room for
   */
  reserve(size: number): number

  /**
   * Sends what was written into the reserved room
   * @param unused bytes of the room left over
   */
  commitStaged(unused?: number): void
}

/**
 * Base for a protocol's pipeline handler, with the outbound half done
 * @class
 */
export abstract class PacketCodec<O = unknown> extends ByteToMessageDecoder<O> {
  /**
   * Causes looked through before giving up
   */
  private static readonly causes: number = 8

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
   * Hangs up on a client too slow to take its frames
   * @param context the connection
   * @param error what went wrong
   */
  public override exceptionCaught(
    context: HandlerContext,
    error: unknown,
  ): Promise<void> {
    if (PacketCodec.overflowed(error)) void context.close()

    return context.fireExceptionCaught(error)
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
    const staging = room < 0 ? null : PacketCodec.staging(context)
    if (writer === null || staging === null) return false

    const offset = staging.reserve(room)
    if (offset < 0) return false

    let taken = -1
    try {
      taken = writer.write(message, staging.stagingBuffer, offset)
    } finally {
      staging.commitStaged(taken < 0 ? room : room - taken)
    }

    return taken >= 0
  }

  /**
   * Whether an error comes from a full outbox
   * @param error what the pipeline caught
   */
  public static overflowed(error: unknown): boolean {
    let current: unknown = error

    for (let step = 0; step < PacketCodec.causes; step++) {
      if (current instanceof QueueFullError) return true
      if (!(current instanceof Error)) return false

      current = current.cause
    }

    return false
  }

  /**
   * Where the next write can be staged directly, or null
   * @param context the codec's place in the pipeline
   */
  public static staging(context: HandlerContext): Staging | null {
    if (context.writesToSocket) return context.channel

    const outlet = context.previous?.handler
    return outlet instanceof TunnelOutlet ? outlet : null
  }

  /**
   * Writes encoded bytes without a promise
   * @param context where the bytes go
   * @param bytes one or more whole frames
   */
  protected static put(context: HandlerContext, bytes: Uint8Array): void {
    if (PacketCodec.stage(context, bytes, 0, bytes.length)) return

    context.writeSync(ByteBuf.wrap(bytes))
  }

  /**
   * Writes a buffer of encoded bytes straight to the socket, false if a handler has to see it
   * @param context where the bytes go
   * @param frame one or more whole frames
   */
  protected static pass(context: HandlerContext, frame: ByteBuf): boolean {
    return PacketCodec.stage(
      context,
      frame.array,
      frame.arrayOffset + frame.readerIndex,
      frame.readableBytes,
    )
  }

  /**
   * Copies bytes into the outbound room, false if there's none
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
    const staging = PacketCodec.staging(context)
    const offset = staging === null ? -1 : staging.reserve(size)
    if (staging === null || offset < 0) return false

    ByteBuf.copyBytes(source, start, staging.stagingBuffer, offset, size)
    staging.commitStaged()

    return true
  }
}
