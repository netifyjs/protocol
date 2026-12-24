/**
 * Raised once a player from an earlier server is back
 * @class
 */
export class Restored {
  /**
   * Clock time it happened, in ms
   */
  public readonly at: number

  /**
   * What the earlier server kept
   */
  public readonly data: unknown

  /**
   * @param at clock time it happened, in ms
   * @param data what the earlier server kept
   */
  private constructor(at: number, data: unknown) {
    this.at = at
    this.data = data
  }

  /**
   * An event stamped with the current time
   * @param data what the earlier server kept
   */
  public static now(data: unknown): Restored {
    return new Restored(Date.now(), data)
  }
}
