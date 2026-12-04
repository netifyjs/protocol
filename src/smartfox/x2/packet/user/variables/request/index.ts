import type { UserVariable } from '../../../../entity/variable/user/index.ts'

/**
 * Sets or changes the sender's own variables
 * @class
 */
export class SetUserVariablesRequest {
  /**
   * Variables to set
   */
  public readonly variables: readonly UserVariable[]

  /**
   * @param variables variables to set
   */
  private constructor(variables: readonly UserVariable[]) {
    this.variables = variables
  }

  /**
   * A user variable update
   * @param variables variables to set
   */
  public static of(
    variables: readonly UserVariable[],
  ): SetUserVariablesRequest {
    return new SetUserVariablesRequest(variables)
  }
}
