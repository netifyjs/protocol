/**
 * Says a player left their seat to watch
 * @class
 */
export class BecameSpectator {
  /**
   * Room the game is in
   */
  public readonly room: number

  /**
   * Always -1 for someone watching
   */
  public readonly playerId: number

  /**
   * Id of who switched, or null for the client itself
   */
  public readonly user: number | null

  /**
   * @param room room the game is in
   * @param playerId always -1 for someone watching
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
   * @param playerId always -1 for someone watching
   * @param user id of who switched, or null
   */
  public static of(
    room: number,
    playerId: number,
    user: number | null,
  ): BecameSpectator {
    return new BecameSpectator(room, playerId, user)
  }
}
