/**
 * Raised once a player lands on a new shard
 * @class
 */
export class Moved {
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
  public static now(): Moved {
    return new Moved(Date.now())
  }
}
