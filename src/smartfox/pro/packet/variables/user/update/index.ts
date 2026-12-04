import type { VariableMap } from '../../../../variable/index.ts'

/**
 * Tells a room someone's variables changed
 * @class
 */
export class UserVariablesUpdate {
  /**
   * Room the user is in
   */
  public readonly room: number

  /**
   * Id of whose variables changed
   */
  public readonly user: number

  /**
   * What changed, null values are deletions
   */
  public readonly variables: VariableMap

  /**
   * @param room room the user is in
   * @param user id of whose variables changed
   * @param variables what changed
   */
  private constructor(room: number, user: number, variables: VariableMap) {
    this.room = room
    this.user = user
    this.variables = variables
  }

  /**
   * A user variable update
   * @param room room the user is in
   * @param user id of whose variables changed
   * @param variables what changed
   */
  public static of(
    room: number,
    user: number,
    variables: VariableMap,
  ): UserVariablesUpdate {
    return new UserVariablesUpdate(room, user, variables)
  }
}
