import {
  DecoderError,
  type ByteBuf,
  type DecoderOptions,
  type HandlerContext,
} from '@netifyjs/netify'

import { PacketCodec } from '../../../protocol/codec/index.ts'
import type { Protocol } from '../../../protocol/index.ts'

/**
 * A protocol that pulls whole packets off a stream
 */
export type FrameReader = Protocol & {
  /**
   * The next whole packet in the buffer, or null
   * @param input bytes so far
   */
  decode(input: ByteBuf): object | null

  /**
   * Total byte size of the next frame across prefix and incoming, or -1
   * @param prefix leftover bytes from earlier reads
   * @param incoming newly arrived bytes
   */
  frameLength?(prefix: ByteBuf, incoming: ByteBuf): number
}

/**
 * Cuts length prefixed frames into packets for one connection
 * @class
 */
export class BinaryCodec extends PacketCodec<object> {
  /**
   * Knows the frame layout and every packet
   */
  private readonly frames: FrameReader

  /**
   * @param protocol knows the frame layout and every packet
   * @param options buffering limits
   */
  public constructor(protocol: FrameReader, options: DecoderOptions) {
    super(protocol, options)

    this.frames = protocol
  }

  /**
   * Every whole packet in the buffer
   * @param context the connection
   * @param input bytes so far
   * @param out where packets go
   */
  protected override decode(
    context: HandlerContext,
    input: ByteBuf,
    out: object[],
  ): void {
    if (!this.protocol.handlesInvalid) {
      for (;;) {
        const start = input.readerIndex
        const packet = this.frames.decode(input)
        if (packet === null) {
          this.markExhausted()
          return
        }

        this.push(out, packet, start)
      }
    }

    for (;;) {
      const start = input.readerIndex
      try {
        const packet = this.frames.decode(input)
        if (packet === null) {
          this.markExhausted()
          return
        }

        this.push(out, packet, start)
      } catch (error) {
        if (!(error instanceof DecoderError) || input.readerIndex === start) {
          this.protocol.clearFailurePolicy()
          throw error
        }

        this.handleStreamInvalid(
          error,
          input.array,
          input.arrayOffset + start,
          input.arrayOffset + input.readerIndex,
          start,
          out,
          true,
        )
      }
    }
  }

  /**
   * Total byte size of the next frame across prefix and incoming, or -1
   * @param prefix leftover bytes from earlier reads
   * @param incoming newly arrived bytes
   */
  protected override nextFrameLength(
    prefix: ByteBuf,
    incoming: ByteBuf,
  ): number {
    if (this.framed() || this.frames.frameLength === undefined) return -1

    return this.frames.frameLength(prefix, incoming)
  }
}
