/**
 * A client answering someone who wants to add it
 * @class
 */
export class BuddyPermissionRequest {
  /**
   * Who asked
   */
  public readonly name: string

  /**
   * True to let them
   */
  public readonly granted: boolean

  /**
   * @param name who asked
   * @param granted true to let them
   */
  private constructor(name: string, granted: boolean) {
    this.name = name
    this.granted = granted
  }

  /**
   * An answer to a buddy request
   * @param name who asked
   * @param granted true to let them
   */
  public static of(name: string, granted: boolean): BuddyPermissionRequest {
    return new BuddyPermissionRequest(name, granted)
  }
}
