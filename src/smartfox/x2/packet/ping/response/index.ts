/* eslint-disable @typescript-eslint/no-extraneous-class */

/**
 * The echo a client times its lag with
 * @class
 */
export class PingPongResponse {
  /**
   * An echo
   */
  public static of(): PingPongResponse {
    return new PingPongResponse()
  }
}
