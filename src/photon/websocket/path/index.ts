import {
  AttributeKey,
  FullHttpRequest,
  InboundHandlerAdapter,
  type Channel,
  type HandlerContext,
} from '@netifyjs/netify'

/**
 * Lets clients upgrade on any path
 * @class
 */
export class UpgradePath extends InboundHandlerAdapter {
  /**
   * The one path the handshake sees
   */
  public static readonly path: string = '/'

  /**
   * Where each connection keeps the address it asked for
   */
  private static readonly original: AttributeKey<string> =
    new AttributeKey<string>('netify:protocol:photon:websocket:uri')

  /**
   * The address a client upgraded on, or null
   * @param channel the connection
   */
  public static uriOf(channel: Channel): string | null {
    return channel.attributes.get<string>(UpgradePath.original)
  }

  /**
   * Remembers an upgrade's address and points it at the one path
   * @param context the connection
   * @param message a request, or anything else
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (
      message instanceof FullHttpRequest &&
      message.headers.hasToken('upgrade', 'websocket')
    ) {
      context.channel.attributes.set<string>(UpgradePath.original, message.uri)
      message.uri = UpgradePath.path
    }

    return context.fireChannelRead(message)
  }
}
