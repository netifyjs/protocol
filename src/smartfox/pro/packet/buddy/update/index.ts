import type { Buddy } from '../../../buddy/index.ts'

/**
 * Tells a client a buddy changed, or that a buddy request failed
 * @class
 */
export class BuddyUpdate {
  /**
   * Who changed, or null on failure
   */
  public readonly buddy: Buddy | null

  /**
   * Why it failed, empty on success
   */
  public readonly error: string

  /**
   * @param buddy who changed, or null
   * @param error why it failed
   */
  private constructor(buddy: Buddy | null, error: string) {
    this.buddy = buddy
    this.error = error
  }

  /**
   * A buddy update or failure
   * @param buddy who changed, or null
   * @param error why it failed
   */
  public static of(buddy: Buddy | null, error: string): BuddyUpdate {
    return new BuddyUpdate(buddy, error)
  }
}
