/**
 * A client changing the variables its buddies see
 * @class
 */
export class BuddyVariablesRequest {
  /**
   * What changed
   */
  public readonly variables: ReadonlyMap<string, string>

  /**
   * @param variables what to set
   */
  private constructor(variables: ReadonlyMap<string, string>) {
    this.variables = variables
  }

  /**
   * A buddy variable change
   * @param variables what to set
   */
  public static of(
    variables: ReadonlyMap<string, string>,
  ): BuddyVariablesRequest {
    return new BuddyVariablesRequest(variables)
  }
}
