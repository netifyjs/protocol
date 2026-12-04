/* eslint-disable @typescript-eslint/no-extraneous-class */

/**
 * Asks for the sender's buddy list
 * @class
 */
export class InitBuddyListRequest {
  /**
   * A request for the list
   */
  public static of(): InitBuddyListRequest {
    return new InitBuddyListRequest()
  }
}
