import type { VariableMap } from '../../../../variable/index.ts'

/**
 * Tells a room its variables changed
 * @class
 */
export class RoomVariablesUpdate {
  /**
   * Room whose variables changed
   */
  public readonly room: number

  /**
   * Id of who changed them
   */
  public readonly user: number

  /**
   * What changed, null values are deletions
   */
  public readonly variables: VariableMap

  /**
   * @param room room whose variables changed
   * @param user id of who changed them
   * @param variables what changed
   */
  private constructor(room: number, user: number, variables: VariableMap) {
    this.room = room
    this.user = user
    this.variables = variables
  }

  /**
   * A room variable update
   * @param room room whose variables changed
   * @param user id of who changed them
   * @param variables what changed
   */
  public static of(
    room: number,
    user: number,
    variables: VariableMap,
  ): RoomVariablesUpdate {
    return new RoomVariablesUpdate(room, user, variables)
  }
}
