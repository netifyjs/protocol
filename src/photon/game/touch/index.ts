import { type HandlerContext, InboundHandlerAdapter } from '@netifyjs/netify'
import type { Clock } from '../clock/index.ts'
import type { GamePeer } from '../peer/index.ts'

/**
 * Notes the time of everything a client sends
 * @class
 */
export class TouchHandler extends InboundHandlerAdapter {
  /**
   * Who the connection belongs to
   */
  private readonly peer: GamePeer

  /**
   * Tells the time
   */
  private readonly clock: Clock

  /**
   * @param peer who the connection belongs to
   * @param clock tells the time
   */
  public constructor(peer: GamePeer, clock: Clock) {
    super()

    this.peer = peer
    this.clock = clock
  }

  /**
   * Stamps the peer and passes the data on
   * @param context the connection
   * @param message whatever arrived
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    this.peer.touched = this.clock.now()
    return context.fireChannelRead(message)
  }
}
