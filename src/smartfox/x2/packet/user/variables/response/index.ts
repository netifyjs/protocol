import type { UserVariable } from '../../../../entity/variable/user/index.ts'

/**
 * User variables that changed
 * @class
 */
export class SetUserVariablesResponse {
  /**
   * Id of the user they belong to
   */
  public readonly user: number

  /**
   * The ones that changed
   */
  public readonly variables: readonly UserVariable[]

  /**
   * @param user id of the user they belong to
   * @param variables the ones that changed
   */
  private constructor(user: number, variables: readonly UserVariable[]) {
    this.user = user
    this.variables = variables
  }

  /**
   * A user variable update
   * @param user id of the user they belong to
   * @param variables the ones that changed
   */
  public static of(
    user: number,
    variables: readonly UserVariable[],
  ): SetUserVariablesResponse {
    return new SetUserVariablesResponse(user, variables)
  }
}
