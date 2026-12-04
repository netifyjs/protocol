import type { BuddyVariable } from '../../../../entity/variable/buddy/index.ts'

/**
 * Sets or changes what buddies see about the sender
 * @class
 */
export class SetBuddyVariablesRequest {
  /**
   * Variables to set
   */
  public readonly variables: readonly BuddyVariable[]

  /**
   * @param variables variables to set
   */
  private constructor(variables: readonly BuddyVariable[]) {
    this.variables = variables
  }

  /**
   * A buddy variable update
   * @param variables variables to set
   */
  public static of(
    variables: readonly BuddyVariable[],
  ): SetBuddyVariablesRequest {
    return new SetBuddyVariablesRequest(variables)
  }
}
