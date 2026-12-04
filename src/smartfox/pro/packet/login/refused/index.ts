/**
 * Turns a login away
 * @class
 */
export class LoginRefused {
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
   * A failed login
   * @param reason shown to the user
   */
  public static of(reason: string): LoginRefused {
    return new LoginRefused(reason)
  }
}
