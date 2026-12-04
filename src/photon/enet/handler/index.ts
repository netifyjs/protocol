import { type HandlerContext, OutboundHandlerAdapter } from '@netifyjs/netify'

import { Frame } from '../../frame/index.ts'
import type { EnetPeer } from '../peer/index.ts'

/**
 * Turns the frames an application writes into commands on the wire
 * @class
 */
export class EnetFrameHandler extends OutboundHandlerAdapter {
  /**
   * The connection frames leave on
   */
  private readonly peer: EnetPeer

  /**
   * @param peer the connection frames leave on
   */
  public constructor(peer: EnetPeer) {
    super()

    this.peer = peer
  }

  /**
   * Queues a frame
   * @param context where to pass other messages
   * @param message what the application wrote
   */
  public override write(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    if (!(message instanceof Frame)) return context.write(message)

    try {
      this.peer.send(message)
    } catch (error) {
      return Promise.reject(
        error instanceof Error
          ? error
          : new Error('Write failed', { cause: error }),
      )
    }

    return Promise.resolve()
  }

  /**
   * Queues a frame nobody waits on
   * @param context the connection's pipeline position
   * @param message what the application wrote
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    if (!(message instanceof Frame)) return false

    try {
      this.peer.send(message)
    } catch (error) {
      context.channel.handleWriteFailure(error)
    }

    return true
  }
}
