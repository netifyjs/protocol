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

/**
 * Raised for a packet a guard turned away before its handler
 * @class
 */
export class Blocked {
  /**
   * What was sent
   */
  public readonly packet: object

  /**
   * Why it was turned away
   */
  public readonly reason: string

  /**
   * @param packet what was sent
   * @param reason why it was turned away
   */
  private constructor(packet: object, reason: string) {
    this.packet = packet
    this.reason = reason
  }

  /**
   * A packet stopped for a reason
   * @param packet what was sent
   * @param reason why it was turned away
   */
  public static of(packet: object, reason: string): Blocked {
    return new Blocked(packet, reason)
  }
}
