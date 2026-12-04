import type { Room } from '../../../room/index.ts'

/**
 * Every room in the zone
 * @class
 */
export class RoomList {
  /**
   * The rooms, in the order clients show them
   */
  public readonly rooms: readonly Room[]

  /**
   * @param rooms the zone's rooms
   */
  private constructor(rooms: readonly Room[]) {
    this.rooms = rooms
  }

  /**
   * A room list
   * @param rooms the zone's rooms
   */
  public static of(rooms: readonly Room[]): RoomList {
    return new RoomList(rooms)
  }
}
