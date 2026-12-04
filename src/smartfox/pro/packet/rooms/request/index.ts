/**
 * A client asking for the zone's rooms
 * @class
 */
export class RoomListRequest {
  /**
   * Room the client is in, -1 for none
   */
  public readonly room: number

  /**
   * @param room room the client is in
   */
  private constructor(room: number) {
    this.room = room
  }

  /**
   * A room list request
   * @param room room the client is in
   */
  public static of(room = -1): RoomListRequest {
    return new RoomListRequest(room)
  }
}
