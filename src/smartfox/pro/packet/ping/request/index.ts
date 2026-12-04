/**
 * A client timing its connection
 * @class
 */
export class RoundTripRequest {
  /**
   * Room the client is in, -1 for none
   */
  public readonly room: number

  /**
   * @param room room the client is in
   */
  private constructor(room: number) {
    this.room = room
  }

  /**
   * A ping
   * @param room room the client is in
   */
  public static of(room = -1): RoundTripRequest {
    return new RoundTripRequest(room)
  }
}
