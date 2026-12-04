import {
  FullHttpRequest,
  FullHttpResponse,
  HttpObjectAggregator,
  HttpResponseStatus,
  HttpServerCodec,
  InboundHandlerAdapter,
  ServerBootstrap,
  type Channel,
  type HandlerContext,
  type ServerChannel,
} from '@netifyjs/netify'

/**
 * One request a web service got
 */
export type WebhookCall = {
  /**
   * GET or POST
   */
  readonly method: string

  /**
   * Path and query string
   */
  readonly uri: string

  /**
   * Content type the caller named, or null
   */
  readonly type: string | null

  /**
   * Content type the caller wants back, or null
   */
  readonly accept: string | null

  /**
   * Body as text
   */
  readonly body: string

  /**
   * Value of the header tests add themselves, or null
   */
  readonly custom: string | null
}

/**
 * What a web service answers
 */
export type WebhookReply = {
  /**
   * HTTP status, 200 if left out
   */
  readonly status?: number

  /**
   * Body as text
   */
  readonly body: string
}

/**
 * Picks the answer to a request now or later, or null to stay silent
 */
export type WebhookAnswer = (
  call: WebhookCall,
) => WebhookReply | Promise<WebhookReply> | null

/**
 * A web service on loopback that answers what a test tells it to
 * @class
 */
export class Webhook extends InboundHandlerAdapter {
  /**
   * Every request so far
   */
  public readonly calls: WebhookCall[]

  /**
   * Picks the answers
   */
  private readonly answer: WebhookAnswer

  /**
   * Connections that are still open
   */
  private readonly open: Set<Channel>

  /**
   * The listener, or null
   */
  private listener: ServerChannel | null

  /**
   * @param answer picks the answers
   */
  private constructor(answer: WebhookAnswer) {
    super()

    this.calls = []
    this.answer = answer
    this.open = new Set<Channel>()
    this.listener = null
  }

  /**
   * A started service
   * @param answer picks the answers
   */
  public static async open(answer: WebhookAnswer): Promise<Webhook> {
    const webhook = new Webhook(answer)

    webhook.listener = await new ServerBootstrap()
      .childHandler((channel: Channel): void => {
        channel.pipeline
          .addLast<HttpServerCodec>('http', new HttpServerCodec())
          .addLast<HttpObjectAggregator>(
            'aggregator',
            new HttpObjectAggregator(65_536),
          )
          .addLast<Webhook>('webhook', webhook)
      })
      .bind({
        /**
         * Loopback only
         */
        hostname: '127.0.0.1',
        /**
         * Any free port
         */
        port: 0,
      })

    return webhook
  }

  /**
   * Address of the service without a path
   */
  public get url(): string {
    return `http://127.0.0.1:${String(this.listener?.port ?? 0)}`
  }

  /**
   * Keeps track of a new connection
   * @param context the connection
   */
  public override channelActive(context: HandlerContext): void | Promise<void> {
    this.open.add(context.channel)

    return context.fireChannelActive()
  }

  /**
   * Forgets a connection that's gone
   * @param context the connection
   */
  public override channelInactive(
    context: HandlerContext,
  ): void | Promise<void> {
    this.open.delete(context.channel)

    return context.fireChannelInactive()
  }

  /**
   * Notes a request and answers it
   * @param context the connection
   * @param message a whole request
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (!(message instanceof FullHttpRequest)) return

    const call: WebhookCall = {
      /**
       * GET or POST
       */
      method: message.method.name,
      /**
       * Path and query string
       */
      uri: message.uri,
      /**
       * Content type the caller named
       */
      type: message.headers.get('content-type'),
      /**
       * Content type the caller wants back
       */
      accept: message.headers.get('accept'),
      /**
       * Body as text
       */
      body: message.content.toString(),
      /**
       * What the test asked to be sent along
       */
      custom: message.headers.get('x-custom'),
    }
    this.calls.push(call)

    const reply = this.answer(call)
    if (reply === null) return

    if (reply instanceof Promise) {
      void reply.then((late: WebhookReply): void => {
        this.respond(context, late)
      })
      return
    }

    this.respond(context, reply)
  }

  /**
   * Writes an answer
   * @param context the connection
   * @param reply status and body
   */
  private respond(context: HandlerContext, reply: WebhookReply): void {
    const response = new FullHttpResponse(
      new HttpResponseStatus(reply.status ?? 200, 'Answer'),
      reply.body,
    )
    response.setContentLength(response.content.readableBytes)
    context.writeAndFlushSync(response)
  }

  /**
   * Hangs up on a caller that gave up on its request
   * @param context the connection
   */
  public override async exceptionCaught(
    context: HandlerContext,
  ): Promise<void> {
    await context.close()
  }

  /**
   * Stops listening
   */
  public async stop(): Promise<void> {
    await Promise.all(
      [...this.open].map<Promise<void>>((channel: Channel): Promise<void> =>
        channel.close(),
      ),
    )
    await this.listener?.close()
  }
}
