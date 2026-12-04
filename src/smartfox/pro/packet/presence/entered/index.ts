import type { User } from '../../../user/index.ts'

/**
 * Tells a room someone walked in
 * @class
 */
export class UserEntered {
  /**
   * Room they entered
   */
  public readonly room: number

  /**
   * Who entered
   */
  public readonly user: User

  /**
   * @param room room they entered
   * @param user who entered
   */
  private constructor(room: number, user: User) {
    this.room = room
    this.user = user
  }

  /**
   * An arrival notice
   * @param room room they entered
   * @param user who entered
   */
  public static of(room: number, user: User): UserEntered {
    return new UserEntered(room, user)
  }
}
