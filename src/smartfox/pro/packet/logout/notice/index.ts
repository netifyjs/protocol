/**
 * Tells a client it is logged out
 * @class
 */
export class LoggedOut {
  /**
   * Always 0
   */
  public readonly room: number

  /**
   * @param room always 0
   */
  private constructor(room: number) {
    this.room = room
  }

  /**
   * A logout notice
   * @param room always 0
   */
  public static of(room = 0): LoggedOut {
    return new LoggedOut(room)
  }
}
