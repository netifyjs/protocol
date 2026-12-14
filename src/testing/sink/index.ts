import {
  BinaryWebSocketFrame,
  OutboundHandlerAdapter,
  TextWebSocketFrame,
  type HandlerContext,
  type WebSocketFrame,
} from '@netifyjs/netify'

/**
 * Captures flushed outbound WebSocket frames on an embedded channel
 * @class
 */
export class FrameSink extends OutboundHandlerAdapter {
  /**
   * Frames written since the last flush
   */
  private pending: WebSocketFrame[]

  /**
   * Flushed frames waiting to be read
   */
  private readonly ready: WebSocketFrame[]

  /**
   * Starts with no queued frames
   */
  public constructor() {
    super()

    this.pending = []
    this.ready = []
  }

  /**
   * Intercepts outbound WebSocket frames before the byte-oriented embedded sink
   * @param context pipeline context
   * @param message outbound frame or bytes
   */
  public override write(context: HandlerContext, message: unknown): void {
    if (
      message instanceof BinaryWebSocketFrame ||
      message instanceof TextWebSocketFrame
    ) {
      this.pending.push(message)
      return
    }

    context.write(message)
  }

  /**
   * Moves buffered WebSocket frames into the readable queue
   * @param context pipeline context
   */
  public override flush(context: HandlerContext): void {
    if (this.pending.length > 0) {
      for (const frame of this.pending) this.ready.push(frame)
      this.pending = []
    }

    context.flush()
  }

  /**
   * Next flushed WebSocket frame, or null
   */
  public take(): WebSocketFrame | null {
    return this.ready.shift() ?? null
  }
}
