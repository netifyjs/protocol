/**
 * Raised for a packet a guard turned away before its handler
 * @class
 */
export class Blocked {
  /**
   * What was sent
   */
  public readonly packet: object

  /**
   * Why it was turned away
   */
  public readonly reason: string

  /**
   * @param packet what was sent
   * @param reason why it was turned away
   */
  private constructor(packet: object, reason: string) {
    this.packet = packet
    this.reason = reason
  }

  /**
   * A packet stopped for a reason
   * @param packet what was sent
   * @param reason why it was turned away
   */
  public static of(packet: object, reason: string): Blocked {
    return new Blocked(packet, reason)
  }
}
