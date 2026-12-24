/**
 * Raised once a dropped player is back on their session
 * @class
 */
export class Returned {
  /**
   * Clock time it happened, in ms
   */
  public readonly at: number

  /**
   * @param at clock time it happened, in ms
   */
  private constructor(at: number) {
    this.at = at
  }

  /**
   * An event stamped with the current time
   */
  public static now(): Returned {
    return new Returned(Date.now())
  }
}
