import {
  ByteBuf,
  ByteToMessageDecoder,
  DecoderError,
  EncoderError,
  type DecoderOptions,
  type HandlerContext,
} from '@netifyjs/netify'

import { PacketCodec } from '../../../codec/index.ts'
import { Frame } from '../../frame/index.ts'
import { ServerClock } from '../clock/index.ts'
import { TcpFraming } from '../framing/index.ts'

/**
 * Settings for a TCP codec
 */
export type TcpOptions = {
  /**
   * Longest frame in bytes, header included
   */
  readonly maxFrameSize?: number

  /**
   * Stamps ping answers
   */
  readonly clock?: ServerClock
}

/**
 * Base for the two ends of a Photon TCP stream
 * @class
 */
export abstract class TcpCodec<O = unknown> extends ByteToMessageDecoder<O> {
  /**
   * Builds and checks frame headers
   */
  protected readonly framing: TcpFraming

  /**
   * Stamps ping answers
   */
  protected readonly clock: ServerClock

  /**
   * The stream can't be read any further
   */
  private broken: boolean

  /**
   * @param options frame limit and clock
   */
  protected constructor(options: TcpOptions = {}) {
    const framing = new TcpFraming(options.maxFrameSize)
    super(TcpCodec.sized<DecoderOptions>({}, framing.limit))

    this.framing = framing
    this.clock = options.clock ?? new ServerClock()
    this.broken = false
  }

  /**
   * Frames what this end sends and lets everything else through
   * @param context where the bytes go
   * @param message anything heading out
   */
  public write(context: HandlerContext, message: unknown): Promise<void> {
    let bytes: Uint8Array | null
    try {
      bytes = this.encode(message)
    } catch (cause) {
      void context.close()
      return Promise.reject(new EncoderError('Encoding failed', { cause }))
    }

    return context.write(bytes === null ? message : ByteBuf.wrap(bytes))
  }

  /**
   * Frames and writes without a promise, false for other messages
   * @param context where the bytes go
   * @param message anything heading out
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    if (message instanceof Frame && this.staged(context, message)) return true

    let bytes: Uint8Array | null
    try {
      bytes = this.encode(message)
    } catch (cause) {
      void context.close()
      throw new EncoderError('Encoding failed', { cause })
    }

    if (bytes === null) return false
    context.writeSync(ByteBuf.wrap(bytes))

    return true
  }

  /**
   * Reads everything whole in the buffer
   * @param context the connection
   * @param input bytes received so far
   * @param out where messages go
   */
  protected override decode(
    context: HandlerContext,
    input: ByteBuf,
    out: O[],
  ): void {
    if (this.broken) {
      input.skipBytes(input.readableBytes)
      return
    }

    this.parse(context, input, out)
  }

  /**
   * Hangs up on a stream that can't be read
   * @param context the connection
   * @param input bytes received so far
   * @param reason what's wrong with it
   */
  protected fail(
    context: HandlerContext,
    input: ByteBuf,
    reason: string,
  ): never {
    this.broken = true
    input.skipBytes(input.readableBytes)
    void context.close()

    throw new DecoderError(reason)
  }

  /**
   * Frames a message straight into the socket's outbound bytes, or false
   * @param context where the bytes go
   * @param frame the message
   */
  private staged(context: HandlerContext, frame: Frame): boolean {
    const size = TcpFraming.HEADER + frame.payload.length
    if (this.framing.refusal(size) !== null) return false

    const staging = PacketCodec.staging(context)
    const offset = staging === null ? -1 : staging.reserve(size)
    if (staging === null || offset < 0) return false

    this.framing.write(frame, staging.stagingBuffer, offset)
    staging.commitStaged()

    return true
  }

  /**
   * The bytes for a message this end sends, or null
   * @param message anything heading out
   */
  protected abstract encode(message: unknown): Uint8Array | null

  /**
   * Pulls whole messages out of the buffer
   * @param context the connection
   * @param input bytes received so far
   * @param out where messages go
   */
  protected abstract parse(
    context: HandlerContext,
    input: ByteBuf,
    out: O[],
  ): void
}
