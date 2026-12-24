import {
  CloseWebSocketFrame,
  InboundHandlerAdapter,
  type HandlerContext,
} from '@netifyjs/netify'

/**
 * Remembers how the server closed a WebSocket
 * @class
 */
export class CloseNotice extends InboundHandlerAdapter {
  /**
   * Close code from the server
   */
  private received: number

  /**
   * Reason from the server
   */
  private text: string

  /**
   * Starts out as a dropped connection
   */
  public constructor() {
    super()

    this.received = 1006
    this.text = ''
  }

  /**
   * Close code from the server
   */
  public get code(): number {
    return this.received
  }

  /**
   * Reason from the server
   */
  public get reason(): string {
    return this.text
  }

  /**
   * Looks for the close frame
   * @param context the connection
   * @param message frame passing through
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (message instanceof CloseWebSocketFrame) {
      this.received = message.statusCode ?? 1005
      this.text = message.reasonText
    }

    context.fireChannelRead(message)
  }
}
