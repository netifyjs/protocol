import type { VariableMap } from '../../../../variable/index.ts'

/**
 * A client changing its own variables
 * @class
 */
export class UserVariablesRequest {
  /**
   * Room the client is in
   */
  public readonly room: number

  /**
   * What changed, null values are deletions
   */
  public readonly variables: VariableMap

  /**
   * @param room room the client is in
   * @param variables what to set
   */
  private constructor(room: number, variables: VariableMap) {
    this.room = room
    this.variables = variables
  }

  /**
   * A user variable change
   * @param room room the client is in
   * @param variables what to set
   */
  public static of(room: number, variables: VariableMap): UserVariablesRequest {
    return new UserVariablesRequest(room, variables)
  }
}
