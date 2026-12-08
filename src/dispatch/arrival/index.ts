import type { Session } from '../session/index.ts'

/**
 * A packet or event tagged with the UDP session it belongs to
 * @class
 */
export class Arrival {
  /**
   * Who it came from
   */
  public readonly session: Session

  /**
   * The packet, or an Opened or Closed event
   */
  public readonly message: object

  /**
   * @param session who it came from
   * @param message the packet or event
   */
  private constructor(session: Session, message: object) {
    this.session = session
    this.message = message
  }

  /**
   * Tags a packet or event with its session
   * @param session who it came from
   * @param message the packet or event
   */
  public static of(session: Session, message: object): Arrival {
    return new Arrival(session, message)
  }
}
