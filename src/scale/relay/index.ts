import {
  ByteBuf,
  InboundHandlerAdapter,
  ShutdownEvent,
  type HandlerContext,
} from '@netifyjs/netify'

/**
 * What a relay tells the tunnel
 */
export type RelayEvents = {
  /**
   * The client sent bytes
   * @param source holds what arrived, borrowed for the call
   * @param start where it begins
   * @param size how many bytes arrived
   */
  read(source: Uint8Array, start: number, size: number): void

  /**
   * The server is stopping
   * @param deadline clock time it gives up, in ms
   */
  stopping(deadline: number): void

  /**
   * The client's connection went away
   */
  closed(): void
}

/**
 * Stands in for a moved session's handlers and passes its bytes both ways
 * @class
 */
export class TunnelRelay extends InboundHandlerAdapter {
  /**
   * Hears what the client does
   */
  private readonly events: RelayEvents

  /**
   * Where this handler sits, or null
   */
  private context: HandlerContext | null

  /**
   * @param events hears what the client does
   */
  public constructor(events: RelayEvents) {
    super()

    this.events = events
    this.context = null
  }

  /**
   * Remembers where the handler sits
   * @param context its place in the pipeline
   */
  public handlerAdded(context: HandlerContext): void {
    this.context = context
  }

  /**
   * Writes bytes from the session's shard to the client
   * @param source holds whole frames and is never written again
   * @param start where they begin
   * @param size how many bytes they take
   */
  public deliver(source: Uint8Array, start: number, size: number): void {
    const context = this.context
    if (context === null) return

    const frame = new ByteBuf(
      source,
      size,
      ByteBuf.defaultMaxCapacity,
      start,
      start + size,
    )
    if (context.writesToSocket) context.channel.send(frame)
    else context.writeAndFlush(frame)
  }

  /**
   * Passes the client's bytes to the session's shard
   * @param context the connection
   * @param message bytes, or anything else
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (!(message instanceof ByteBuf)) {
      context.fireChannelRead(message)
      return
    }

    const size = message.readableBytes

    this.events.read(
      message.array,
      message.arrayOffset + message.readerIndex,
      size,
    )
    message.skipBytes(size)
  }

  /**
   * Passes on word of a server stop
   * @param context the connection
   * @param event whatever happened
   */
  public override userEventTriggered(
    context: HandlerContext,
    event: unknown,
  ): void {
    if (event instanceof ShutdownEvent) this.events.stopping(event.deadline)

    context.fireUserEventTriggered(event)
  }

  /**
   * Hangs up once frames may have gone missing
   * @param context the connection
   * @param error what went wrong
   */
  public override exceptionCaught(
    context: HandlerContext,
    error: unknown,
  ): void {
    context.fireExceptionCaught(error)
    void context.close()
  }

  /**
   * Tells the session's shard the client went away
   * @param context the connection
   */
  public override channelInactive(context: HandlerContext): void {
    this.context = null
    this.events.closed()

    context.fireChannelInactive()
  }
}
