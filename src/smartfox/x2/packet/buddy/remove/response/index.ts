import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * A buddy that left the list, or why they stayed
 * @class
 */
export class RemoveBuddyResponse {
  /**
   * Name of the removed buddy
   */
  public readonly name: string

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param name name of the removed buddy
   * @param error why it failed, or null
   */
  private constructor(name: string, error: SfsError | null) {
    this.name = name
    this.error = error
  }

  /**
   * A buddy that was removed
   * @param name name of the removed buddy
   */
  public static success(name: string): RemoveBuddyResponse {
    return new RemoveBuddyResponse(name, null)
  }

  /**
   * A removal the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): RemoveBuddyResponse {
    return new RemoveBuddyResponse('', error)
  }
}
