/**
 * A spectator asking for a player seat
 * @class
 */
export class SpectatorToPlayerRequest {
  /**
   * Id of the game room, -1 if missing
   */
  public readonly room: number

  /**
   * @param room id of the game room, -1 if missing
   */
  private constructor(room: number) {
    this.room = room
  }

  /**
   * A move to a player seat
   * @param room id of the game room, -1 if missing
   */
  public static of(room: number): SpectatorToPlayerRequest {
    return new SpectatorToPlayerRequest(room)
  }
}
