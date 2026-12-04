/**
 * A spectator asking for a seat in the game
 * @class
 */
export class BecomePlayerRequest {
  /**
   * Room the game is in
   */
  public readonly room: number

  /**
   * @param room room the game is in
   */
  private constructor(room: number) {
    this.room = room
  }

  /**
   * A request to play
   * @param room room the game is in
   */
  public static of(room = -1): BecomePlayerRequest {
    return new BecomePlayerRequest(room)
  }
}
