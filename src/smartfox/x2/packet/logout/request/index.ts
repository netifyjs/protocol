/* eslint-disable @typescript-eslint/no-extraneous-class */

/**
 * Asks to leave the zone
 * @class
 */
export class LogoutRequest {
  /**
   * A logout
   */
  public static of(): LogoutRequest {
    return new LogoutRequest()
  }
}
