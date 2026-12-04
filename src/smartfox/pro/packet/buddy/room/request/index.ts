/**
 * A client asking which rooms a buddy is in
 * @class
 */
export class BuddyRoomRequest {
  /**
   * The buddy's user id
   */
  public readonly buddy: number

  /**
   * @param buddy the buddy's user id
   */
  private constructor(buddy: number) {
    this.buddy = buddy
  }

  /**
   * A request to find a buddy
   * @param buddy the buddy's user id
   */
  public static of(buddy: number): BuddyRoomRequest {
    return new BuddyRoomRequest(buddy)
  }
}
