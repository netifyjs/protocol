/**
 * How many people a room holds right now
 * @class
 */
export class UserCount {
  /**
   * Room being counted
   */
  public readonly room: number

  /**
   * Players inside
   */
  public readonly users: number

  /**
   * Spectators inside
   */
  public readonly spectators: number

  /**
   * @param room room being counted
   * @param users players inside
   * @param spectators spectators inside
   */
  private constructor(room: number, users: number, spectators: number) {
    this.room = room
    this.users = users
    this.spectators = spectators
  }

  /**
   * A head count
   * @param room room being counted
   * @param users players inside
   * @param spectators spectators inside
   */
  public static of(room: number, users: number, spectators: number): UserCount {
    return new UserCount(room, users, spectators)
  }
}
