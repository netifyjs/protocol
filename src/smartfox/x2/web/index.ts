import {
  FullHttpRequest,
  FullHttpResponse,
  HttpMethod,
  HttpResponseStatus,
  InboundHandlerAdapter,
  type HandlerContext,
} from '@netifyjs/netify'

import { BlueBox } from '../bluebox/gateway/index.ts'
import type { SessionLookup } from '../sessions/index.ts'

/**
 * What the HTTP side of a server needs
 */
export type WebOptions = {
  /**
   * The HTTP tunnel, or null to switch it off
   */
  readonly bluebox?: BlueBox | null

  /**
   * Finds sessions that ask for a key, or null to switch encryption off
   */
  readonly sessions?: SessionLookup | null
}

/**
 * Answers the tunnel's posts and hands out encryption keys
 * @class
 */
export class WebHandler extends InboundHandlerAdapter {
  /**
   * Path clients ask for a key on
   */
  public static readonly cryptoPath: string = '/BlueBox/CryptoManager'

  /**
   * Form field the session token travels in
   */
  public static readonly tokenField: string = 'SessToken'

  /**
   * The HTTP tunnel, or null
   */
  private readonly bluebox: BlueBox | null

  /**
   * Finds sessions that ask for a key, or null
   */
  private readonly sessions: SessionLookup | null

  /**
   * @param options what the HTTP side needs
   */
  public constructor(options: WebOptions) {
    super()

    this.bluebox = options.bluebox ?? null
    this.sessions = options.sessions ?? null
  }

  /**
   * The path of a request target, with or without a host in front
   * @param uri what the request line asked for
   */
  private static pathOf(uri: string): string {
    return URL.parse(uri, 'http://localhost')?.pathname ?? uri
  }

  /**
   * Answers tunnel and key requests, and passes on the rest
   * @param context the HTTP connection
   * @param message an aggregated request
   */
  public override async channelRead(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    if (
      !(message instanceof FullHttpRequest) ||
      message.method !== HttpMethod.POST
    ) {
      await context.fireChannelRead(message)
      return
    }

    const path = WebHandler.pathOf(message.uri)

    if (path === BlueBox.path && this.bluebox !== null) {
      await this.tunnel(context, message, this.bluebox)
      return
    }

    if (path === WebHandler.cryptoPath && this.sessions !== null) {
      await this.key(context, message, this.sessions)
      return
    }

    await context.fireChannelRead(message)
  }

  /**
   * Runs one tunnel request and writes what comes back
   * @param context the HTTP connection
   * @param request the client's post
   * @param bluebox where tunnelled sessions live
   */
  private async tunnel(
    context: HandlerContext,
    request: FullHttpRequest,
    bluebox: BlueBox,
  ): Promise<void> {
    const value = this.field(request, BlueBox.field)
    if (value === null) {
      await this.reply(context, request, HttpResponseStatus.BAD_REQUEST, '')
      return
    }

    const answer = await bluebox.handle(
      value,
      context.channel.remoteAddress,
      context.channel.remotePort,
    )
    await this.reply(context, request, HttpResponseStatus.OK, answer)
  }

  /**
   * Gives a session its key and switches its encryption on
   * @param context the HTTP connection
   * @param request the client's post
   * @param sessions finds the session by its token
   */
  private async key(
    context: HandlerContext,
    request: FullHttpRequest,
    sessions: SessionLookup,
  ): Promise<void> {
    const token = this.field(request, WebHandler.tokenField)
    const secret = token === null ? null : await sessions.secure(token)
    if (secret === null) {
      await this.reply(context, request, HttpResponseStatus.BAD_REQUEST, '')
      return
    }

    await this.reply(context, request, HttpResponseStatus.OK, secret)
  }

  /**
   * One field of a posted form, or null
   * @param request the client's post
   * @param name the field to read
   */
  private field(request: FullHttpRequest, name: string): string | null {
    const body = request.content
      .readString(request.content.readableBytes)
      .replaceAll('\0', '')

    return new URLSearchParams(body).get(name)
  }

  /**
   * Writes a text response
   * @param context the HTTP connection
   * @param request what's being answered
   * @param status how it went
   * @param text the response body
   */
  private async reply(
    context: HandlerContext,
    request: FullHttpRequest,
    status: HttpResponseStatus,
    text: string,
  ): Promise<void> {
    const response = new FullHttpResponse(status, text)
    response.headers.set('content-type', 'text/plain; charset=utf-8')
    response.setContentLength(response.content.readableBytes)
    response.setKeepAlive(request.isKeepAlive())

    await context.writeAndFlush(response)
    if (!request.isKeepAlive()) await context.close()
  }
}
