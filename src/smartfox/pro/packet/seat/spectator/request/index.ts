/**
 * A player asking to watch instead
 * @class
 */
export class BecomeSpectatorRequest {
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
   * A request to watch
   * @param room room the game is in
   */
  public static of(room = -1): BecomeSpectatorRequest {
    return new BecomeSpectatorRequest(room)
  }
}
