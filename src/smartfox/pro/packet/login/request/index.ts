/**
 * A client asking to log in to a zone
 * @class
 */
export class LoginRequest {
  /**
   * Zone to log in to
   */
  public readonly zone: string

  /**
   * Name the user typed
   */
  public readonly name: string

  /**
   * Password the user typed, often a hash
   */
  public readonly password: string

  /**
   * @param zone zone to log in to
   * @param name name the user typed
   * @param password password, empty for guests
   */
  private constructor(zone: string, name: string, password: string) {
    this.zone = zone
    this.name = name
    this.password = password
  }

  /**
   * A login
   * @param zone zone to log in to
   * @param name name the user typed
   * @param password password, empty for guests
   */
  public static of(zone: string, name: string, password = ''): LoginRequest {
    return new LoginRequest(zone, name, password)
  }
}
