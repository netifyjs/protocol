/**
 * Someone left a room
 * @class
 */
export class UserExitRoomEvent {
  /**
   * Id of the room
   */
  public readonly room: number

  /**
   * Id of whoever left
   */
  public readonly user: number

  /**
   * @param room id of the room
   * @param user id of whoever left
   */
  private constructor(room: number, user: number) {
    this.room = room
    this.user = user
  }

  /**
   * A departure from a room
   * @param room id of the room
   * @param user id of whoever left
   */
  public static of(room: number, user: number): UserExitRoomEvent {
    return new UserExitRoomEvent(room, user)
  }
}
