/**
 * Tells the zone a room is gone
 * @class
 */
export class RoomDeleted {
  /**
   * Id of the room that went
   */
  public readonly room: number

  /**
   * @param room id of the room that went
   */
  private constructor(room: number) {
    this.room = room
  }

  /**
   * A deleted room notice
   * @param room id of the room that went
   */
  public static of(room: number): RoomDeleted {
    return new RoomDeleted(room)
  }
}
