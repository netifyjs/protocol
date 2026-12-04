import type { ByteBuf, HandlerContext } from '@netifyjs/netify'

import { Frame } from '../../frame/index.ts'
import { TcpCodec, type TcpOptions } from '../codec/index.ts'
import { TcpFraming } from '../framing/index.ts'
import { TcpPing } from '../ping/index.ts'
import { TcpPong } from '../pong/index.ts'

/**
 * Reads a server's TCP stream and sends frames and pings
 * @class
 */
export class TcpClientCodec extends TcpCodec<Frame | TcpPong> {
  /**
   * @param options frame limit
   */
  public constructor(options: TcpOptions = {}) {
    super(options)
  }

  /**
   * The bytes for a frame or a ping, or null
   * @param message anything heading out
   */
  protected override encode(message: unknown): Uint8Array | null {
    if (message instanceof Frame) return this.framing.encode(message)
    if (message instanceof TcpPing) return message.encode()

    return null
  }

  /**
   * Reads every whole frame and ping answer
   * @param context the connection
   * @param input bytes received so far
   * @param out where frames and answers go
   */
  protected override parse(
    context: HandlerContext,
    input: ByteBuf,
    out: (Frame | TcpPong)[],
  ): void {
    while (input.readableBytes >= TcpFraming.SHORTEST) {
      const start = input.readerIndex
      if (input.getUint8(start) === TcpFraming.PING) {
        input.skipBytes(1)
        out.push(TcpPong.of(input.readInt32(), input.readInt32()))
        continue
      }

      const size = input.getUint32(start + 1)
      const reason = this.framing.refusal(size)
      if (reason !== null) this.fail(context, input, reason)
      if (input.readableBytes < size) return

      input.skipBytes(5)
      const channel = input.readUint8()
      const delivery = TcpFraming.delivery(input.readUint8())
      out.push(
        Frame.of(input.readBytes(size - TcpFraming.HEADER), delivery, channel),
      )
    }
  }
}
