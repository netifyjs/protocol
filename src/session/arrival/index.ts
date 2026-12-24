import type { Session } from '../client/index.ts'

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
   * Lane it came in on
   */
  public readonly lane: number

  /**
   * @param session who it came from
   * @param message the packet or event
   * @param lane lane it came in on
   */
  private constructor(session: Session, message: object, lane: number) {
    this.session = session
    this.message = message
    this.lane = lane
  }

  /**
   * Tags a packet or event with its session
   * @param session who it came from
   * @param message the packet or event
   * @param lane lane it came in on
   */
  public static of(session: Session, message: object, lane = 0): Arrival {
    return new Arrival(session, message, lane)
  }
}
