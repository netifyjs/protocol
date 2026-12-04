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
   * @param bytes a copy of what arrived
   */
  read(bytes: Uint8Array): void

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
   * Bound once for failed writes
   */
  private readonly refused: (error: unknown) => void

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
    this.refused = (error: unknown): void => {
      const context = this.context
      if (context === null) return

      void context.fireExceptionCaught(error)
      void context.close()
    }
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
   * @param bytes whole frames
   */
  public deliver(bytes: Uint8Array): void {
    const context = this.context
    if (context === null) return

    context.write(ByteBuf.wrap(bytes)).catch(this.refused)
    void context.flush()
  }

  /**
   * Passes the client's bytes to the session's shard
   * @param context the connection
   * @param message bytes, or anything else
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (!(message instanceof ByteBuf)) return context.fireChannelRead(message)

    this.events.read(message.readBytes(message.readableBytes))
  }

  /**
   * Passes on word of a server stop
   * @param context the connection
   * @param event whatever happened
   */
  public override userEventTriggered(
    context: HandlerContext,
    event: unknown,
  ): Promise<void> {
    if (event instanceof ShutdownEvent) this.events.stopping(event.deadline)

    return context.fireUserEventTriggered(event)
  }

  /**
   * Tells the session's shard the client went away
   * @param context the connection
   */
  public override channelInactive(context: HandlerContext): Promise<void> {
    this.context = null
    this.events.closed()

    return context.fireChannelInactive()
  }
}
