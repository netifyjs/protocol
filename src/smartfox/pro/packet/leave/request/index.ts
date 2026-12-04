/**
 * A client leaving one of its rooms
 * @class
 */
export class LeaveRoomRequest {
  /**
   * Room to leave
   */
  public readonly room: number

  /**
   * @param room room to leave
   */
  private constructor(room: number) {
    this.room = room
  }

  /**
   * A leave request
   * @param room room to leave
   */
  public static of(room: number): LeaveRoomRequest {
    return new LeaveRoomRequest(room)
  }
}
