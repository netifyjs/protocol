/**
 * Tells a client it left its zone
 * @class
 */
export class LogoutResponse {
  /**
   * Zone that was left
   */
  public readonly zone: string

  /**
   * @param zone zone that was left
   */
  private constructor(zone: string) {
    this.zone = zone
  }

  /**
   * A finished logout
   * @param zone zone that was left
   */
  public static of(zone: string): LogoutResponse {
    return new LogoutResponse(zone)
  }
}
