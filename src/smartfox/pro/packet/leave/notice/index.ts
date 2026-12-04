/**
 * Tells a client it has left a room
 * @class
 */
export class RoomLeft {
  /**
   * Room that was left
   */
  public readonly room: number

  /**
   * @param room room that was left
   */
  private constructor(room: number) {
    this.room = room
  }

  /**
   * A leave notice
   * @param room room that was left
   */
  public static of(room: number): RoomLeft {
    return new RoomLeft(room)
  }
}
