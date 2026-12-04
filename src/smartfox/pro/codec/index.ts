import { ByteBuf, DecoderError, type HandlerContext } from '@netifyjs/netify'

import { PacketCodec } from '../../../codec/index.ts'
import type { SmartFoxPro } from '../protocol/index.ts'

/**
 * Cuts the byte stream at zero bytes and turns each message into a packet
 * @class
 */
export class SmartFoxProCodec extends PacketCodec<object> {
  /**
   * The protocol that knows the messages
   */
  private readonly protocol: SmartFoxPro

  /**
   * Whether the bytes arriving belong to a message that was too long
   */
  private dropping: boolean

  /**
   * @param protocol the protocol that knows the messages
   */
  public constructor(protocol: SmartFoxPro) {
    super(protocol)

    this.protocol = protocol
    this.dropping = false
  }

  /**
   * Decodes every whole message in the buffer, hanging up on one that's too long
   * @param context the connection
   * @param input bytes gathered so far
   * @param out where finished packets go
   */
  protected override decode(
    context: HandlerContext,
    input: ByteBuf,
    out: object[],
  ): void {
    const protocol = this.protocol
    const limit = protocol.maxFrameLength

    for (;;) {
      const end = input.indexOf(0)
      const size = (end === -1 ? input.writerIndex : end) - input.readerIndex
      if (this.dropping || size > limit) {
        if (out.length > 0) return

        input.skipBytes(end === -1 ? input.readableBytes : size + 1)
        if (!this.dropping) {
          void context.fireExceptionCaught(
            new DecoderError('Frame is too large'),
          )
        }

        this.dropping = end === -1
        if (this.dropping) return

        continue
      }

      if (end === -1) return

      const start = input.readerIndex
      const text = input.readString(size)
      input.skipBytes(1)
      if (size === 0) continue

      const packet = protocol.decode(text)
      const answer = protocol.answer(packet)
      if (answer === null) {
        this.push(out, packet, start)
        continue
      }

      if (out.length > 0) {
        input.readerIndex = start
        return
      }

      const bytes = protocol.encode(answer)
      if (bytes !== null) context.writeAndFlushSync(ByteBuf.wrap(bytes))
    }
  }
}
