import type { Room } from '../../../../entity/room/index.ts'

/**
 * Rooms that matched a search
 * @class
 */
export class FindRoomsResponse {
  /**
   * Every match, possibly none
   */
  public readonly rooms: readonly Room[]

  /**
   * @param rooms every match, possibly none
   */
  private constructor(rooms: readonly Room[]) {
    this.rooms = rooms
  }

  /**
   * A room search result
   * @param rooms every match, possibly none
   */
  public static of(rooms: readonly Room[]): FindRoomsResponse {
    return new FindRoomsResponse(rooms)
  }
}
