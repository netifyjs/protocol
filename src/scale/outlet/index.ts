import {
  ByteBuf,
  OutboundHandlerAdapter,
  type HandlerContext,
} from '@netifyjs/netify'

/**
 * Takes each frame a moved session writes
 * @param bytes a copy of one frame
 */
export type OutletSink = (bytes: Uint8Array) => void

/**
 * Catches a moved session's frames before they reach its outbox
 * @class
 */
export class TunnelOutlet extends OutboundHandlerAdapter {
  /**
   * Where frames go
   */
  private readonly sink: OutletSink

  /**
   * @param sink where frames go
   */
  public constructor(sink: OutletSink) {
    super()

    this.sink = sink
  }

  /**
   * Sends a frame on its way and lets the rest through
   * @param context the connection
   * @param message a frame, or anything else
   */
  public override write(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    if (!(message instanceof ByteBuf)) return context.write(message)

    this.sink(message.readBytes(message.readableBytes))
    return Promise.resolve()
  }

  /**
   * Sends a frame on its way without a promise
   * @param context the connection
   * @param message a frame, or anything else
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    if (!(message instanceof ByteBuf)) return false

    this.sink(message.readBytes(message.readableBytes))
    return true
  }
}
