/**
 * Says a spectator took a seat
 * @class
 */
export class BecamePlayer {
  /**
   * Room the game is in
   */
  public readonly room: number

  /**
   * Seat they got, 0 or less if none was free
   */
  public readonly playerId: number

  /**
   * Id of who switched, or null for the client itself
   */
  public readonly user: number | null

  /**
   * @param room room the game is in
   * @param playerId seat they got
   * @param user id of who switched, or null
   */
  private constructor(room: number, playerId: number, user: number | null) {
    this.room = room
    this.playerId = playerId
    this.user = user
  }

  /**
   * A seat change notice
   * @param room room the game is in
   * @param playerId seat they got
   * @param user id of who switched, or null
   */
  public static of(
    room: number,
    playerId: number,
    user: number | null,
  ): BecamePlayer {
    return new BecamePlayer(room, playerId, user)
  }
}
