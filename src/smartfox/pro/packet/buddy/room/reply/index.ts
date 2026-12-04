/**
 * The rooms a buddy is in
 * @class
 */
export class BuddyRooms {
  /**
   * Room ids
   */
  public readonly rooms: readonly number[]

  /**
   * @param rooms room ids
   */
  private constructor(rooms: readonly number[]) {
    this.rooms = rooms
  }

  /**
   * A buddy's whereabouts
   * @param rooms room ids
   */
  public static of(rooms: readonly number[]): BuddyRooms {
    return new BuddyRooms(rooms)
  }
}
