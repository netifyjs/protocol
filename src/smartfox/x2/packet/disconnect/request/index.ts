/* eslint-disable @typescript-eslint/no-extraneous-class */

/**
 * Says the client is going and won't reconnect
 * @class
 */
export class ManualDisconnectionRequest {
  /**
   * A goodbye
   */
  public static of(): ManualDisconnectionRequest {
    return new ManualDisconnectionRequest()
  }
}
