import {
  FullHttpRequest,
  FullHttpResponse,
  HttpMethod,
  HttpResponseStatus,
  InboundHandlerAdapter,
  type HandlerContext,
} from '@netifyjs/netify'

import { BlueBox } from '../bluebox/gateway/index.ts'

/**
 * What the HTTP side of a server needs
 */
export type WebOptions = {
  /**
   * The HTTP tunnel
   */
  readonly bluebox: BlueBox
}

/**
 * Answers the tunnel's posts and the policy file
 * @class
 */
export class WebHandler extends InboundHandlerAdapter {
  /**
   * What a URL encoded form body looks like
   */
  private static readonly encoded: RegExp = /^(?:[^%<{]|%[0-9a-f]{2})*$/i

  /**
   * Where tunnelled sessions live
   */
  private readonly bluebox: BlueBox

  /**
   * @param options what the HTTP side needs
   */
  public constructor(options: WebOptions) {
    super()

    this.bluebox = options.bluebox
  }

  /**
   * Answers a tunnel request or the policy file, and passes on the rest
   * @param context the HTTP connection
   * @param message an aggregated request
   */
  public override async channelRead(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    if (!(message instanceof FullHttpRequest)) {
      await context.fireChannelRead(message)
      return
    }

    const query = message.uri.indexOf('?')
    const path = query === -1 ? message.uri : message.uri.slice(0, query)

    if (path === BlueBox.path && message.method === HttpMethod.POST) {
      await this.tunnel(context, message)
      return
    }

    const policy = this.bluebox.policy
    if (path === '/crossdomain.xml' && policy !== null) {
      await this.reply(context, message, policy, 'text/xml')
      return
    }

    await this.missing(context, message)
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
   * Runs one tunnel request and writes what comes back
   * @param context the HTTP connection
   * @param request the client's post
   */
  private async tunnel(
    context: HandlerContext,
    request: FullHttpRequest,
  ): Promise<void> {
    const value = WebHandler.field(
      request.content.readString(request.content.readableBytes),
    )
    if (value === null) {
      const refused = new FullHttpResponse(HttpResponseStatus.BAD_REQUEST)
      refused.setContentLength(0)
      await context.writeAndFlush(refused)
      return
    }

    const answer = await this.bluebox.handle(
      value,
      context.channel.remoteAddress,
      context.channel.remotePort,
    )
    await this.reply(context, request, answer, 'text/plain')
  }

  /**
   * The tunnel field of a posted form, URL encoded or not
   * @param body what the client posted
   */
  private static field(body: string): string | null {
    const prefix = `${BlueBox.field}=`
    if (body.startsWith(prefix) && !WebHandler.encoded.test(body)) {
      return body.slice(prefix.length)
    }

    return new URLSearchParams(body).get(BlueBox.field)
  }

  /**
   * Writes a text response
   * @param context the HTTP connection
   * @param request what's being answered
   * @param text the response body
   * @param type its content type
   */
  private async reply(
    context: HandlerContext,
    request: FullHttpRequest,
    text: string,
    type: string,
  ): Promise<void> {
    const response = new FullHttpResponse(HttpResponseStatus.OK, text)
    response.headers.set('content-type', `${type}; charset=utf-8`)
    response.setContentLength(response.content.readableBytes)
    response.setKeepAlive(request.isKeepAlive())

    await context.writeAndFlush(response)
    if (!request.isKeepAlive()) await context.close()
  }
}
