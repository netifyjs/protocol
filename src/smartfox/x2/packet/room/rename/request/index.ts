/**
 * Asks to rename a room
 * @class
 */
export class ChangeRoomNameRequest {
  /**
   * Id of the room, -1 if missing
   */
  public readonly room: number

  /**
   * What to call it from now on
   */
  public readonly name: string

  /**
   * @param room id of the room, -1 if missing
   * @param name what to call it from now on
   */
  private constructor(room: number, name: string) {
    this.room = room
    this.name = name
  }

  /**
   * A rename
   * @param room id of the room, -1 if missing
   * @param name what to call it from now on
   */
  public static of(room: number, name: string): ChangeRoomNameRequest {
    return new ChangeRoomNameRequest(room, name)
  }
}
