import type { Room } from '../../../room/index.ts'

/**
 * Tells the zone a room was created
 * @class
 */
export class RoomAdded {
  /**
   * The new room
   */
  public readonly room: Room

  /**
   * @param room the new room
   */
  private constructor(room: Room) {
    this.room = room
  }

  /**
   * A new room notice
   * @param room the new room
   */
  public static of(room: Room): RoomAdded {
    return new RoomAdded(room)
  }
}
