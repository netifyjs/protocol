/**
 * Lets the client carry on to login
 * @class
 */
export class VersionAccepted {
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
   * An accepted version check
   * @param room always 0
   */
  public static of(room = 0): VersionAccepted {
    return new VersionAccepted(room)
  }
}
