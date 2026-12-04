/**
 * What a ban is tied to
 */
export const BanMode = {
  /**
   * The address the user connects from
   */
  BY_ADDRESS: 0,
  /**
   * The user's name
   */
  BY_NAME: 1,
} as const

/**
 * Asks the server to ban a user
 * @class
 */
export class BanUserRequest {
  /**
   * Id of the user to ban, -1 if missing
   */
  public readonly user: number

  /**
   * What the user is told first, or empty
   */
  public readonly message: string

  /**
   * Whether the name or the address is banned
   */
  public readonly mode: number

  /**
   * Seconds the user gets before it happens
   */
  public readonly delaySeconds: number

  /**
   * How long the ban lasts
   */
  public readonly durationHours: number

  /**
   * @param user id of the user to ban, -1 if missing
   * @param message what the user is told first, or empty
   * @param mode whether the name or the address is banned
   * @param delaySeconds seconds the user gets before it happens
   * @param durationHours how long the ban lasts
   */
  private constructor(
    user: number,
    message: string,
    mode: number,
    delaySeconds: number,
    durationHours: number,
  ) {
    this.user = user
    this.message = message
    this.mode = mode
    this.delaySeconds = delaySeconds
    this.durationHours = durationHours
  }

  /**
   * A ban
   * @param user id of the user to ban, -1 if missing
   * @param message what the user is told first, or empty
   * @param mode whether the name or the address is banned
   * @param delaySeconds seconds the user gets before it happens
   * @param durationHours how long the ban lasts
   */
  public static of(
    user: number,
    message = '',
    mode: number = BanMode.BY_NAME,
    delaySeconds = 5,
    durationHours = 24,
  ): BanUserRequest {
    return new BanUserRequest(user, message, mode, delaySeconds, durationHours)
  }
}
