/**
 * Tells a room someone left
 * @class
 */
export class UserLeft {
  /**
   * Room they left
   */
  public readonly room: number

  /**
   * Id of who left
   */
  public readonly user: number

  /**
   * @param room room they left
   * @param user id of who left
   */
  private constructor(room: number, user: number) {
    this.room = room
    this.user = user
  }

  /**
   * A departure notice
   * @param room room they left
   * @param user id of who left
   */
  public static of(room: number, user: number): UserLeft {
    return new UserLeft(room, user)
  }
}
