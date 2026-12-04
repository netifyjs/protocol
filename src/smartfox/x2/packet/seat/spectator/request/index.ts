/**
 * A player asking to watch instead
 * @class
 */
export class PlayerToSpectatorRequest {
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
   * A move to a spectator seat
   * @param room id of the game room, -1 if missing
   */
  public static of(room: number): PlayerToSpectatorRequest {
    return new PlayerToSpectatorRequest(room)
  }
}
