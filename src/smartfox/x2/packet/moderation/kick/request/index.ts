/**
 * Asks the server to throw a user out
 * @class
 */
export class KickUserRequest {
  /**
   * Id of the user to kick, -1 if missing
   */
  public readonly user: number

  /**
   * What the user is told first, or empty
   */
  public readonly message: string

  /**
   * Seconds the user gets before it happens
   */
  public readonly delaySeconds: number

  /**
   * @param user id of the user to kick, -1 if missing
   * @param message what the user is told first, or empty
   * @param delaySeconds seconds the user gets before it happens
   */
  private constructor(user: number, message: string, delaySeconds: number) {
    this.user = user
    this.message = message
    this.delaySeconds = delaySeconds
  }

  /**
   * A kick
   * @param user id of the user to kick, -1 if missing
   * @param message what the user is told first, or empty
   * @param delaySeconds seconds the user gets before it happens
   */
  public static of(
    user: number,
    message = '',
    delaySeconds = 5,
  ): KickUserRequest {
    return new KickUserRequest(user, message, Math.max(0, delaySeconds))
  }
}
