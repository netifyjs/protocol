import type { Buddy } from '../../../buddy/index.ts'

/**
 * A client's whole buddy list
 * @class
 */
export class BuddyList {
  /**
   * The client's own buddy variables
   */
  public readonly variables: ReadonlyMap<string, string>

  /**
   * Everyone on the list
   */
  public readonly buddies: readonly Buddy[]

  /**
   * @param variables the client's own buddy variables
   * @param buddies everyone on the list
   */
  private constructor(
    variables: ReadonlyMap<string, string>,
    buddies: readonly Buddy[],
  ) {
    this.variables = variables
    this.buddies = buddies
  }

  /**
   * A buddy list
   * @param variables the client's own buddy variables
   * @param buddies everyone on the list
   */
  public static of(
    variables: ReadonlyMap<string, string>,
    buddies: readonly Buddy[],
  ): BuddyList {
    return new BuddyList(variables, buddies)
  }
}
