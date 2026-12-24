/**
 * Raised once a resumable session loses its connection
 * @class
 */
export class Dropped {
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
  public static now(): Dropped {
    return new Dropped(Date.now())
  }
}
