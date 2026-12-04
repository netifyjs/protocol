import type { Buddy } from '../../../../entity/buddy/index.ts'
import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * A buddy that joined the list, or why they did not
 * @class
 */
export class AddBuddyResponse {
  /**
   * Who was added, or null
   */
  public readonly buddy: Buddy | null

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param buddy who was added, or null
   * @param error why it failed, or null
   */
  private constructor(buddy: Buddy | null, error: SfsError | null) {
    this.buddy = buddy
    this.error = error
  }

  /**
   * A buddy that was added
   * @param buddy who was added
   */
  public static success(buddy: Buddy): AddBuddyResponse {
    return new AddBuddyResponse(buddy, null)
  }

  /**
   * A buddy the server refused to add
   * @param error why it failed
   */
  public static failure(error: SfsError): AddBuddyResponse {
    return new AddBuddyResponse(null, error)
  }
}
