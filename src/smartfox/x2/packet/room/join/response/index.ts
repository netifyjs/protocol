import type { Room } from '../../../../entity/room/index.ts'
import type { User } from '../../../../entity/user/index.ts'
import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * Someone inside a room and the seat they hold there
 */
export type Occupant = {
  /**
   * Who it is
   */
  readonly user: User

  /**
   * Their player id in that room
   */
  readonly playerId: number
}

/**
 * The server's answer to joining a room
 * @class
 */
export class JoinRoomResponse {
  /**
   * Room that was joined, or null
   */
  public readonly room: Room | null

  /**
   * Everyone inside, the joiner included
   */
  public readonly occupants: readonly Occupant[]

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param room room that was joined, or null
   * @param occupants everyone inside, the joiner included
   * @param error why it failed, or null
   */
  private constructor(
    room: Room | null,
    occupants: readonly Occupant[],
    error: SfsError | null,
  ) {
    this.room = room
    this.occupants = occupants
    this.error = error
  }

  /**
   * A join that went through
   * @param room room that was joined
   * @param occupants everyone inside, the joiner included
   */
  public static success(
    room: Room,
    occupants: readonly Occupant[],
  ): JoinRoomResponse {
    return new JoinRoomResponse(room, occupants, null)
  }

  /**
   * A join the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): JoinRoomResponse {
    return new JoinRoomResponse(null, [], error)
  }
}
