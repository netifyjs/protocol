/**
 * Asks to set or clear a room password
 * @class
 */
export class ChangeRoomPasswordRequest {
  /**
   * Id of the room, -1 if missing
   */
  public readonly room: number

  /**
   * New password, empty to clear it
   */
  public readonly password: string

  /**
   * @param room id of the room, -1 if missing
   * @param password new password, empty to clear it
   */
  private constructor(room: number, password: string) {
    this.room = room
    this.password = password
  }

  /**
   * A password change
   * @param room id of the room, -1 if missing
   * @param password new password, empty to clear it
   */
  public static of(room: number, password: string): ChangeRoomPasswordRequest {
    return new ChangeRoomPasswordRequest(room, password)
  }
}
