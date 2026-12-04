/**
 * Tells a client a buddy is off its list
 * @class
 */
export class BuddyRemoved {
  /**
   * The buddy's name
   */
  public readonly name: string

  /**
   * @param name the buddy's name
   */
  private constructor(name: string) {
    this.name = name
  }

  /**
   * A removed buddy notice
   * @param name the buddy's name
   */
  public static of(name: string): BuddyRemoved {
    return new BuddyRemoved(name)
  }
}
