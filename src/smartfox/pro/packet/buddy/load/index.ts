/**
 * A client asking for its buddy list
 * @class
 */
export class LoadBuddiesRequest {
  /**
   * Always -1
   */
  public readonly room: number

  /**
   * @param room always -1
   */
  private constructor(room: number) {
    this.room = room
  }

  /**
   * A buddy list request
   * @param room always -1
   */
  public static of(room = -1): LoadBuddiesRequest {
    return new LoadBuddiesRequest(room)
  }
}
