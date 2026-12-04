/**
 * A room was removed
 * @class
 */
export class RoomLostEvent {
  /**
   * Id of the room that is gone
   */
  public readonly room: number

  /**
   * @param room id of the room that is gone
   */
  private constructor(room: number) {
    this.room = room
  }

  /**
   * A room that is gone
   * @param room id of the room that is gone
   */
  public static of(room: number): RoomLostEvent {
    return new RoomLostEvent(room)
  }
}
