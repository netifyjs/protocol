/**
 * The answer a client stops its clock on
 * @class
 */
export class RoundTripReply {
  /**
   * Room the ping came from
   */
  public readonly room: number

  /**
   * @param room room the ping came from
   */
  private constructor(room: number) {
    this.room = room
  }

  /**
   * A pong
   * @param room room the ping came from
   */
  public static of(room: number): RoundTripReply {
    return new RoundTripReply(room)
  }
}
