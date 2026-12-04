/**
 * Raised once for a connection that just came up
 * @class
 */
export class Opened {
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
  public static now(): Opened {
    return new Opened(Date.now())
  }
}

/**
 * Raised once for a connection that just went away
 * @class
 */
export class Closed {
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
  public static now(): Closed {
    return new Closed(Date.now())
  }
}
