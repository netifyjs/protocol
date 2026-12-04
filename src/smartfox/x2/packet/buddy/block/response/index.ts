import type { Buddy } from '../../../../entity/buddy/index.ts'
import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * A buddy that was blocked or unblocked, or why not
 * @class
 */
export class BlockBuddyResponse {
  /**
   * Name of the buddy
   */
  public readonly name: string

  /**
   * Whether they are blocked now
   */
  public readonly blocked: boolean

  /**
   * Their full data, or null
   */
  public readonly buddy: Buddy | null

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param name name of the buddy
   * @param blocked whether they are blocked now
   * @param buddy their full data, or null
   * @param error why it failed, or null
   */
  private constructor(
    name: string,
    blocked: boolean,
    buddy: Buddy | null,
    error: SfsError | null,
  ) {
    this.name = name
    this.blocked = blocked
    this.buddy = buddy
    this.error = error
  }

  /**
   * A block state that changed
   * @param name name of the buddy
   * @param blocked whether they are blocked now
   * @param buddy their full data, or null
   */
  public static success(
    name: string,
    blocked: boolean,
    buddy: Buddy | null = null,
  ): BlockBuddyResponse {
    return new BlockBuddyResponse(name, blocked, buddy, null)
  }

  /**
   * A block the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): BlockBuddyResponse {
    return new BlockBuddyResponse('', false, null, error)
  }
}
