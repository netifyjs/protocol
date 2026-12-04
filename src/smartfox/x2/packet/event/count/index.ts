/**
 * New head counts for a room
 * @class
 */
export class UserCountChangeEvent {
  /**
   * Id of the room
   */
  public readonly room: number

  /**
   * Players inside
   */
  public readonly userCount: number

  /**
   * Spectators inside
   */
  public readonly spectatorCount: number

  /**
   * @param room id of the room
   * @param userCount players inside
   * @param spectatorCount spectators inside
   */
  private constructor(room: number, userCount: number, spectatorCount: number) {
    this.room = room
    this.userCount = userCount
    this.spectatorCount = spectatorCount
  }

  /**
   * A head count update
   * @param room id of the room
   * @param userCount players inside
   * @param spectatorCount spectators inside
   */
  public static of(
    room: number,
    userCount: number,
    spectatorCount = 0,
  ): UserCountChangeEvent {
    return new UserCountChangeEvent(room, userCount, spectatorCount)
  }
}
