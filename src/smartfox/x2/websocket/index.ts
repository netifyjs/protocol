import {
  BinaryWebSocketFrame,
  ByteBuf,
  ContinuationWebSocketFrame,
  DuplexHandlerAdapter,
  FullHttpRequest,
  FullHttpResponse,
  HttpResponseStatus,
  WebSocketHandshakeComplete,
  type ChannelSetup,
  type HandlerContext,
} from '@netifyjs/netify'

/**
 * Carries the binary protocol over WebSocket messages
 * @class
 */
export class WebSocketBridge extends DuplexHandlerAdapter {
  /**
   * Path clients open their socket on
   */
  public static readonly path: string = '/BlueBox/websocket'

  /**
   * Builds the game's pipeline once the socket is open
   */
  private readonly setup: ChannelSetup

  /**
   * @param setup builds the game's pipeline once the socket is open
   */
  public constructor(setup: ChannelSetup) {
    super()

    this.setup = setup
  }

  /**
   * Adds the game's handlers after the upgrade
   * @param context the connection
   * @param event whatever happened
   */
  public override async userEventTriggered(
    context: HandlerContext,
    event: unknown,
  ): Promise<void> {
    if (event instanceof WebSocketHandshakeComplete) {
      await this.setup(context.channel)
      await context.fireChannelActive()
    }

    await context.fireUserEventTriggered(event)
  }

  /**
   * Passes on the bytes of binary messages
   * @param context the connection
   * @param message a frame, or anything else
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (
      message instanceof BinaryWebSocketFrame ||
      message instanceof ContinuationWebSocketFrame
    ) {
      return context.fireChannelRead(message.content)
    }

    if (message instanceof FullHttpRequest)
      return this.missing(context, message)

    return context.fireChannelRead(message)
  }

  /**
   * Answers a request for a path nothing serves
   * @param context the HTTP connection
   * @param request what's being answered
   */
  private async missing(
    context: HandlerContext,
    request: FullHttpRequest,
  ): Promise<void> {
    const response = new FullHttpResponse(HttpResponseStatus.NOT_FOUND, '')
    response.setContentLength(0)
    response.setKeepAlive(request.isKeepAlive())

    await context.writeAndFlush(response)
    if (!request.isKeepAlive()) await context.close()
  }

  /**
   * Sends each framed packet as one binary message
   * @param context the connection
   * @param message bytes heading out, or anything else
   */
  public override write(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    return context.write(
      message instanceof ByteBuf ? new BinaryWebSocketFrame(message) : message,
    )
  }

  /**
   * Sends each framed packet as one binary message, without a promise
   * @param context the connection
   * @param message bytes heading out, or anything else
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    if (!(message instanceof ByteBuf)) return false

    context.writeSync(new BinaryWebSocketFrame(message))
    return true
  }
}
