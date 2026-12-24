import {
  EncoderError,
  InboundHandlerAdapter,
  WebSocketHandshakeComplete,
  type HandlerContext,
} from '@netifyjs/netify'

import { Arrival } from '../../../session/arrival/index.ts'
import { Closed, Invalid, Opened } from '../../../session/event/index.ts'
import type { LinkSink } from '../sink/index.ts'

/**
 * Hands decoded packets from a pipeline to its link
 * @class
 */
export class LinkReader extends InboundHandlerAdapter {
  /**
   * Link listening to this pipeline
   */
  private readonly sink: LinkSink

  /**
   * Whether an active channel is ready for packets
   */
  private readonly immediate: boolean

  /**
   * @param sink link listening to this pipeline
   * @param immediate whether an active channel is ready for packets
   */
  public constructor(sink: LinkSink, immediate: boolean) {
    super()

    this.sink = sink
    this.immediate = immediate
  }

  /**
   * Opens plain streams
   * @param context the connection
   */
  public override channelActive(context: HandlerContext): void {
    if (this.immediate) this.sink.opened(null)
    context.fireChannelActive()
  }

  /**
   * Opens upgraded WebSockets
   * @param context the connection
   * @param event whatever happened
   */
  public override userEventTriggered(
    context: HandlerContext,
    event: unknown,
  ): void {
    if (event instanceof WebSocketHandshakeComplete) this.sink.opened(null)
    context.fireUserEventTriggered(event)
  }

  /**
   * Passes packets on
   * @param context the connection
   * @param message what the codec made of the bytes
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (message instanceof Arrival) {
      if (message.message instanceof Opened) this.sink.opened(message.session)
      else if (message.message instanceof Closed) this.sink.closed()
      else this.read(message.message, message.lane)

      return
    }

    if (typeof message === 'object' && message !== null) this.read(message, 0)
    else context.fireChannelRead(message)
  }

  /**
   * Reports the end of the connection
   * @param context the connection
   */
  public override channelInactive(context: HandlerContext): void {
    this.sink.closed()
    context.fireChannelInactive()
  }

  /**
   * Reports trouble and hangs up on broken input
   * @param context the connection
   * @param error whatever was thrown
   */
  public override exceptionCaught(
    context: HandlerContext,
    error: unknown,
  ): void {
    this.sink.failed(
      error instanceof Error
        ? error
        : new Error('Connection failed', { cause: error }),
    )
    if (!(error instanceof EncoderError)) void context.close()
  }

  /**
   * Sorts packets from what couldn't be read
   * @param message decoded packet, or an Invalid event
   * @param lane lane it came in on
   */
  private read(message: object, lane: number): void {
    if (!(message instanceof Invalid)) this.sink.received(message, lane)
    else if (message.quiet) this.sink.skipped(lane)
    else this.sink.garbled(message.error, lane)
  }
}
