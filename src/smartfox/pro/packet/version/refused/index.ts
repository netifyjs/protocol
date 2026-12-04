/**
 * Tells the client its API is too old
 * @class
 */
export class VersionRefused {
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
   * A refused version check
   * @param room always 0
   */
  public static of(room = 0): VersionRefused {
    return new VersionRefused(room)
  }
}
