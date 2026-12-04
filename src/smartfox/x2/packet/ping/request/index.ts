/* eslint-disable @typescript-eslint/no-extraneous-class */

/**
 * A keep-alive the lag monitor times
 * @class
 */
export class PingPongRequest {
  /**
   * A ping
   */
  public static of(): PingPongRequest {
    return new PingPongRequest()
  }
}
