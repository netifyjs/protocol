/**
 * A client emptying its buddy list
 * @class
 */
export class ClearBuddiesRequest {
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
   * A request to drop every buddy
   * @param room always -1
   */
  public static of(room = -1): ClearBuddiesRequest {
    return new ClearBuddiesRequest(room)
  }
}
