/**
 * Someone dropped off the server
 * @class
 */
export class UserLostEvent {
  /**
   * Id of whoever is gone
   */
  public readonly user: number

  /**
   * @param user id of whoever is gone
   */
  private constructor(user: number) {
    this.user = user
  }

  /**
   * A user who is gone
   * @param user id of whoever is gone
   */
  public static of(user: number): UserLostEvent {
    return new UserLostEvent(user)
  }
}
