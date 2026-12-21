import {
  DecoderError,
  type ByteBuf,
  type DecoderOptions,
  type HandlerContext,
} from '@netifyjs/netify'

import { PacketCodec } from '../../../protocol/codec/index.ts'
import type { TextProtocol } from '../protocol/index.ts'

/**
 * Cuts a text protocol's stream into packets for one connection
 * @class
 */
export class TextCodec extends PacketCodec<object> {
  /**
   * Knows the delimiter and every packet
   */
  private readonly text: TextProtocol

  /**
   * Bytes past the reader already searched for a delimiter
   */
  private searched: number

  /**
   * @param protocol knows the delimiter and every packet
   * @param options buffering limits
   */
  public constructor(protocol: TextProtocol, options: DecoderOptions) {
    super(protocol, options)

    this.text = protocol
    this.searched = 0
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
        const end = this.text.find(input, start + this.searched)
        if (end < 0) {
          this.searched = input.readableBytes
          this.markExhausted()
          return
        }

        this.searched = 0
        const packet = this.text.take(input, end)
        if (packet !== null) this.push(out, packet, start)
      }
    }

    for (;;) {
      const start = input.readerIndex
      const end = this.text.find(input, start + this.searched)
      if (end < 0) {
        this.searched = input.readableBytes
        this.markExhausted()
        return
      }

      this.searched = 0
      try {
        const packet = this.text.take(input, end)
        if (packet !== null) this.push(out, packet, start)
      } catch (error) {
        if (!(error instanceof DecoderError) || input.readerIndex === start) {
          this.protocol.clearFailurePolicy()
          throw error
        }

        this.handleStreamInvalid(
          error,
          input.array,
          input.arrayOffset + start,
          input.arrayOffset + end,
          start,
          out,
          false,
        )
      }
    }
  }

  /**
   * Moves back to a packet nobody took and searches again from there
   * @param input the buffer the packet came from
   * @param message the first packet not handed on
   */
  protected override rewind(input: ByteBuf, message: object): boolean {
    this.searched = 0
    return super.rewind(input, message)
  }
}
