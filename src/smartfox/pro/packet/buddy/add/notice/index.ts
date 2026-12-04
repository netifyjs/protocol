import type { Buddy } from '../../../../buddy/index.ts'

/**
 * Tells a client a buddy joined its list
 * @class
 */
export class BuddyAdded {
  /**
   * Who was added
   */
  public readonly buddy: Buddy

  /**
   * @param buddy who was added
   */
  private constructor(buddy: Buddy) {
    this.buddy = buddy
  }

  /**
   * An added buddy notice
   * @param buddy who was added
   */
  public static of(buddy: Buddy): BuddyAdded {
    return new BuddyAdded(buddy)
  }
}
