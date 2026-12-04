/**
 * A client logging out of its zone
 * @class
 */
export class LogoutRequest {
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
   * A logout
   * @param room always -1
   */
  public static of(room = -1): LogoutRequest {
    return new LogoutRequest(room)
  }
}
