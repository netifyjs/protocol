import type { BuddyVariable } from '../../../../entity/variable/buddy/index.ts'
import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * Buddy variables that changed, or why they did not
 * @class
 */
export class SetBuddyVariablesResponse {
  /**
   * Name of whoever owns them
   */
  public readonly name: string

  /**
   * The ones that changed
   */
  public readonly variables: readonly BuddyVariable[]

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param name name of whoever owns them
   * @param variables the ones that changed
   * @param error why it failed, or null
   */
  private constructor(
    name: string,
    variables: readonly BuddyVariable[],
    error: SfsError | null,
  ) {
    this.name = name
    this.variables = variables
    this.error = error
  }

  /**
   * A buddy variable update
   * @param name name of whoever owns them
   * @param variables the ones that changed
   */
  public static success(
    name: string,
    variables: readonly BuddyVariable[],
  ): SetBuddyVariablesResponse {
    return new SetBuddyVariablesResponse(name, variables, null)
  }

  /**
   * An update the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): SetBuddyVariablesResponse {
    return new SetBuddyVariablesResponse('', [], error)
  }
}
