import { type HandlerContext, IdleStateHandler } from '@netifyjs/netify'

/**
 * Notices a client that stopped sending, without a promise per write
 * @class
 */
export class QuietWatch extends IdleStateHandler {
  /**
   * @param timeout time allowed between received data in ms
   */
  public constructor(timeout: number) {
    super({
      /**
       * Time allowed between received data
       */
      readerIdle: timeout,
    })
  }

  /**
   * Passes a write on untouched
   * @param context where the write goes
   * @param message what's being written
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    context.writeSync(message)

    return true
  }
}
