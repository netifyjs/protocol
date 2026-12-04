/**
 * What the server decided about a login
 * @class
 */
export class LoginVerdict {
  /**
   * Name the user plays under
   */
  public readonly name: string

  /**
   * Whether they can kick and ban
   */
  public readonly moderator: boolean

  /**
   * Why they were turned away, or null
   */
  public readonly reason: string | null

  /**
   * @param name name the user plays under
   * @param moderator whether they can kick and ban
   * @param reason why they were turned away, or null
   */
  private constructor(name: string, moderator: boolean, reason: string | null) {
    this.name = name
    this.moderator = moderator
    this.reason = reason
  }

  /**
   * Lets the user in
   * @param name name they play under
   * @param moderator whether they can kick and ban
   */
  public static accept(name: string, moderator = false): LoginVerdict {
    return new LoginVerdict(name, moderator, null)
  }

  /**
   * Turns the user away
   * @param reason what to tell them
   */
  public static refuse(reason: string): LoginVerdict {
    return new LoginVerdict('', false, reason)
  }
}
