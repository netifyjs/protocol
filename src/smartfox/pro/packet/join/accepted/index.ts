import type { Room } from '../../../room/index.ts'
import type { User } from '../../../user/index.ts'
import type { VariableMap } from '../../../variable/index.ts'

/**
 * Tells a client it is inside a room
 * @class
 */
export class JoinAccepted {
  /**
   * Room that was joined
   */
  public readonly room: number

  /**
   * The client's seat in a game room, -1 outside one
   */
  public readonly playerId: number

  /**
   * The room's variables
   */
  public readonly variables: VariableMap

  /**
   * Everyone inside, the client included
   */
  public readonly users: readonly User[]

  /**
   * @param room room that was joined
   * @param playerId the client's seat in a game room
   * @param variables the room's variables
   * @param users everyone inside
   */
  private constructor(
    room: number,
    playerId: number,
    variables: VariableMap,
    users: readonly User[],
  ) {
    this.room = room
    this.playerId = playerId
    this.variables = variables
    this.users = users
  }

  /**
   * A successful join
   * @param room room that was joined
   * @param playerId the client's seat in a game room
   * @param variables the room's variables
   * @param users everyone inside
   */
  public static of(
    room: number,
    playerId: number,
    variables: VariableMap,
    users: readonly User[],
  ): JoinAccepted {
    return new JoinAccepted(room, playerId, variables, users)
  }

  /**
   * A successful join listing who's in a room right now
   * @param room the room, with the client already added
   * @param playerId the client's seat in a game room
   */
  public static into(room: Room, playerId = -1): JoinAccepted {
    return new JoinAccepted(room.id, playerId, room.variables, [
      ...room.users.values(),
    ])
  }
}
