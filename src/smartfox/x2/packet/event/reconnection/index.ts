/* eslint-disable @typescript-eslint/no-extraneous-class */

/**
 * Says a dropped session can no longer be resumed
 * @class
 */
export class ReconnectionFailureEvent {
  /**
   * A refused reconnection
   */
  public static of(): ReconnectionFailureEvent {
    return new ReconnectionFailureEvent()
  }
}
