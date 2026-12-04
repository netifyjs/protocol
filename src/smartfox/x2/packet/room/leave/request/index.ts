/**
 * Asks to leave a room
 * @class
 */
export class LeaveRoomRequest {
  /**
   * Id of the room, or null for the last one joined
   */
  public readonly room: number | null

  /**
   * @param room id of the room, or null for the last one joined
   */
  private constructor(room: number | null) {
    this.room = room
  }

  /**
   * A leave
   * @param room id of the room, or null for the last one joined
   */
  public static of(room: number | null = null): LeaveRoomRequest {
    return new LeaveRoomRequest(room)
  }
}
