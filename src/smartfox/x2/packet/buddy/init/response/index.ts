import type { Buddy } from '../../../../entity/buddy/index.ts'
import type { BuddyVariable } from '../../../../entity/variable/buddy/index.ts'
import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * A user's buddy list, or why it could not be loaded
 * @class
 */
export class InitBuddyListResponse {
  /**
   * Everyone on the list
   */
  public readonly buddies: readonly Buddy[]

  /**
   * The user's own buddy variables
   */
  public readonly variables: readonly BuddyVariable[]

  /**
   * Custom states the zone offers
   */
  public readonly states: readonly string[]

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param buddies everyone on the list
   * @param variables the user's own buddy variables
   * @param states custom states the zone offers
   * @param error why it failed, or null
   */
  private constructor(
    buddies: readonly Buddy[],
    variables: readonly BuddyVariable[],
    states: readonly string[],
    error: SfsError | null,
  ) {
    this.buddies = buddies
    this.variables = variables
    this.states = states
    this.error = error
  }

  /**
   * A buddy list that loaded
   * @param buddies everyone on the list
   * @param variables the user's own buddy variables
   * @param states custom states the zone offers
   */
  public static success(
    buddies: readonly Buddy[],
    variables: readonly BuddyVariable[],
    states: readonly string[] = [],
  ): InitBuddyListResponse {
    return new InitBuddyListResponse(buddies, variables, states, null)
  }

  /**
   * A buddy list that failed to load
   * @param error why it failed
   */
  public static failure(error: SfsError): InitBuddyListResponse {
    return new InitBuddyListResponse([], [], [], error)
  }
}
