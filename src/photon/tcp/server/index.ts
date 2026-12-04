import { ByteBuf, type HandlerContext } from '@netifyjs/netify'

import { Frame } from '../../frame/index.ts'
import { TcpCodec, type TcpOptions } from '../codec/index.ts'
import { TcpFraming } from '../framing/index.ts'
import { TcpPing } from '../ping/index.ts'
import { TcpPong } from '../pong/index.ts'

/**
 * Reads a client's TCP stream and answers its pings
 * @class
 */
export class TcpServerCodec extends TcpCodec<Frame> {
  /**
   * @param options frame limit and clock
   */
  public constructor(options: TcpOptions = {}) {
    super(options)
  }

  /**
   * The bytes for a frame, or null
   * @param message anything heading out
   */
  protected override encode(message: unknown): Uint8Array | null {
    return message instanceof Frame ? this.framing.encode(message) : null
  }

  /**
   * Reads every whole frame and answers every whole ping
   * @param context the connection
   * @param input bytes received so far
   * @param out where frames go
   */
  protected override parse(
    context: HandlerContext,
    input: ByteBuf,
    out: Frame[],
  ): void {
    while (input.isReadable()) {
      const start = input.readerIndex
      const first = input.getUint8(start)
      if (first === TcpFraming.PING) {
        if (input.readableBytes < TcpPing.SIZE) return

        input.skipBytes(1)
        this.answer(context, TcpPing.of(input.readInt32()))
        continue
      }

      if (first !== TcpFraming.MAGIC) {
        this.fail(context, input, 'Frame is malformed')
      }

      if (input.readableBytes < 5) return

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

  /**
   * Sends a ping straight back with the server's time
   * @param context the connection
   * @param ping what the client sent
   */
  private answer(context: HandlerContext, ping: TcpPing): void {
    const pong = TcpPong.of(this.clock.now(), ping.clientTime)

    context.writeAndFlushSync(ByteBuf.wrap(pong.encode()))
  }
}
