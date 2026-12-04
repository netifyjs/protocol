import {
  FullHttpRequest,
  FullHttpResponse,
  HttpClientCodec,
  HttpObjectAggregator,
  HttpResponseStatus,
  HttpServerCodec,
  InboundHandlerAdapter,
  TextWebSocketFrame,
  WebSocketClientProtocolHandler,
  WebSocketHandshakeComplete,
  WebSocketServerProtocolHandler,
  type Channel,
  type ChannelSetup,
  type HandlerContext,
} from '@netifyjs/netify'

import { BinaryBridge } from '../binary/index.ts'
import { TextFraming } from '../framing/index.ts'
import { MessageBridge } from '../message/index.ts'
import { WebSocketNegotiation } from '../negotiation/index.ts'
import { UpgradePath } from '../path/index.ts'
import { UpgradeQuery } from '../query/index.ts'
import { Subprotocol, type SubprotocolName } from '../subprotocol/index.ts'
import { TextBridge } from '../text/index.ts'

/**
 * Settings for a WebSocket transport
 */
export type WebSocketOptions = {
  /**
   * Longest message in bytes
   */
  readonly maxMessageSize?: number

  /**
   * Subprotocols a server agrees to
   */
  readonly subprotocols?: readonly SubprotocolName[]
}

/**
 * Turns an upgraded WebSocket into a Photon transport
 * @class
 */
export class WebSocketBridge extends InboundHandlerAdapter {
  /**
   * Pipeline name of the handler that trades messages
   */
  public static readonly messages: string = 'photon:messages'

  /**
   * Subprotocol of a client that names none
   */
  public static readonly fallback: SubprotocolName = Subprotocol.GP_BINARY_V16

  /**
   * Largest upgrade request in bytes
   */
  private static readonly request: number = 65_536

  /**
   * Builds the pipeline above the transport
   */
  private readonly setup: ChannelSetup

  /**
   * Longest message in bytes
   */
  private readonly limit: number

  /**
   * Whether this end hands out session ids
   */
  private readonly serves: boolean

  /**
   * @param setup builds the pipeline above the transport
   * @param options message limit
   * @param serves whether this end hands out session ids
   */
  private constructor(
    setup: ChannelSetup,
    options: WebSocketOptions,
    serves: boolean,
  ) {
    super()

    this.setup = setup
    this.limit = options.maxMessageSize ?? MessageBridge.defaultLimit
    this.serves = serves
  }

  /**
   * The handler that follows a server's WebSocket handshake
   * @param setup builds the pipeline above the transport
   * @param options message limit
   */
  public static server(
    setup: ChannelSetup,
    options: WebSocketOptions = {},
  ): WebSocketBridge {
    return new WebSocketBridge(setup, options, true)
  }

  /**
   * The handler that follows a client's WebSocket handshake
   * @param setup builds the pipeline above the transport
   * @param options message limit
   */
  public static client(
    setup: ChannelSetup,
    options: WebSocketOptions = {},
  ): WebSocketBridge {
    return new WebSocketBridge(setup, options, false)
  }

  /**
   * Everything an accepted connection needs to speak Photon over WebSocket
   * @param setup builds the pipeline above the transport
   * @param options message limit and subprotocols
   */
  public static listener(
    setup: ChannelSetup,
    options: WebSocketOptions = {},
  ): ChannelSetup {
    return (channel: Channel): void => {
      channel.pipeline
        .addLast<HttpServerCodec>('http', new HttpServerCodec())
        .addLast<HttpObjectAggregator>(
          'body',
          new HttpObjectAggregator(WebSocketBridge.request),
        )
        .addLast<UpgradePath>('path', new UpgradePath())
        .addLast<WebSocketServerProtocolHandler>(
          'websocket',
          new WebSocketServerProtocolHandler({
            /**
             * Where every upgrade is pointed
             */
            path: UpgradePath.path,
            /**
             * Names the server echoes
             */
            subprotocols: options.subprotocols ?? Object.values(Subprotocol),
            /**
             * One frame may hold a whole message
             */
            maxFramePayloadLength:
              options.maxMessageSize ?? MessageBridge.defaultLimit,
          }),
        )
        .addLast<WebSocketBridge>(
          'bridge',
          WebSocketBridge.server(setup, options),
        )
    }
  }

  /**
   * Everything a connection needs to reach a Photon server over WebSocket
   * @param uri address with the path and query the client sends
   * @param subprotocol name the client asks for
   * @param setup builds the pipeline above the transport
   * @param options message limit
   */
  public static connector(
    uri: string,
    subprotocol: SubprotocolName,
    setup: ChannelSetup,
    options: WebSocketOptions = {},
  ): ChannelSetup {
    return (channel: Channel): void => {
      channel.pipeline
        .addLast<HttpClientCodec>('http', new HttpClientCodec())
        .addLast<HttpObjectAggregator>(
          'body',
          new HttpObjectAggregator(WebSocketBridge.request),
        )
        .addLast<WebSocketClientProtocolHandler>(
          'websocket',
          new WebSocketClientProtocolHandler({
            /**
             * Server address
             */
            uri,
            /**
             * The one name on offer
             */
            subprotocols: [subprotocol],
            /**
             * One frame may hold a whole message
             */
            maxFramePayloadLength:
              options.maxMessageSize ?? MessageBridge.defaultLimit,
          }),
        )
        .addLast<WebSocketBridge>(
          'bridge',
          WebSocketBridge.client(setup, options),
        )
    }
  }

  /**
   * Turns away requests that aren't upgrades
   * @param context the connection
   * @param message a request, or anything else
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (!(message instanceof FullHttpRequest)) {
      return context.fireChannelRead(message)
    }

    return WebSocketBridge.refuse(context)
  }

  /**
   * Builds the transport once the socket is upgraded
   * @param context the connection
   * @param event whatever happened
   */
  public override async userEventTriggered(
    context: HandlerContext,
    event: unknown,
  ): Promise<void> {
    if (event instanceof WebSocketHandshakeComplete) {
      await this.open(context, event)
    }

    await context.fireUserEventTriggered(event)
  }

  /**
   * Answers a plain request and hangs up
   * @param context the connection
   */
  private static async refuse(context: HandlerContext): Promise<void> {
    const status = HttpResponseStatus.UPGRADE_REQUIRED
    const response = new FullHttpResponse(status, status.reasonPhrase)
    response.setContentLength(response.content.readableBytes)
    response.headers.set('Connection', 'close').set('Upgrade', 'websocket')

    await context.writeAndFlush(response)
    await context.close()
  }

  /**
   * Records the upgrade, adds the message handler and runs the setup
   * @param context the connection
   * @param event the finished handshake
   */
  private async open(
    context: HandlerContext,
    event: WebSocketHandshakeComplete,
  ): Promise<void> {
    const channel = context.channel
    const negotiation = this.negotiate(channel, event)
    negotiation.attach(channel)

    context.pipeline.addAfter<MessageBridge>(
      context.name,
      WebSocketBridge.messages,
      negotiation.json
        ? new TextBridge(this.limit)
        : new BinaryBridge(this.limit),
    )
    await this.setup(channel)

    if (negotiation.session !== null) {
      await context.writeAndFlush(
        new TextWebSocketFrame(new TextFraming().encode(negotiation.session)),
      )
    }

    await context.fireChannelActive()
  }

  /**
   * What the handshake settled
   * @param channel the connection
   * @param event the finished handshake
   */
  private negotiate(
    channel: Channel,
    event: WebSocketHandshakeComplete,
  ): WebSocketNegotiation {
    const subprotocol =
      WebSocketNegotiation.known(event.subprotocol) ?? WebSocketBridge.fallback
    const query = UpgradeQuery.parse(UpgradePath.uriOf(channel) ?? event.uri)
    const session =
      this.serves && subprotocol === Subprotocol.JSON
        ? crypto.randomUUID()
        : null

    return WebSocketNegotiation.of(subprotocol, query, session)
  }
}
