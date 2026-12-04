/**
 * Keeps a client out of a room
 * @class
 */
export class JoinRefused {
  /**
   * Shown to the user
   */
  public readonly reason: string

  /**
   * @param reason shown to the user
   */
  private constructor(reason: string) {
    this.reason = reason
  }

  /**
   * A failed join
   * @param reason shown to the user
   */
  public static of(reason: string): JoinRefused {
    return new JoinRefused(reason)
  }
}
