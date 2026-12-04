import type { User } from '../../../entity/user/index.ts'

/**
 * Someone walked into a room the client is in
 * @class
 */
export class UserEnterRoomEvent {
  /**
   * Id of the room
   */
  public readonly room: number

  /**
   * Who came in, or null
   */
  public readonly user: User | null

  /**
   * Seat they hold in that room
   */
  public readonly playerId: number

  /**
   * @param room id of the room
   * @param user who came in, or null
   * @param playerId seat they hold in that room
   */
  private constructor(room: number, user: User | null, playerId: number) {
    this.room = room
    this.user = user
    this.playerId = playerId
  }

  /**
   * A newcomer to a room
   * @param room id of the room
   * @param user who came in
   * @param playerId seat they hold in that room
   */
  public static of(
    room: number,
    user: User,
    playerId: number,
  ): UserEnterRoomEvent {
    return new UserEnterRoomEvent(room, user, playerId)
  }
}
