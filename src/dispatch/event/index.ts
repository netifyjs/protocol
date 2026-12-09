import type { DecoderError } from '@netifyjs/netify'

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

/**
 * Raised for a framed inbound packet that failed decoding or validation
 * @class
 */
export class Invalid {
  /**
   * Short description of why the packet failed
   */
  public readonly reason: string

  /**
   * Underlying decode error
   */
  public readonly error: DecoderError

  /**
   * Copy of the offending frame payload bytes, bounded by maxFrameLength
   */
  public readonly raw: Uint8Array

  /**
   * Cumulative invalid packet count for this session, starting at 1
   */
  public readonly count: number

  /**
   * @param error underlying decode error
   * @param raw offending frame payload bytes
   * @param count cumulative invalid packet count for this session
   */
  private constructor(error: DecoderError, raw: Uint8Array, count: number) {
    this.reason = error.message
    this.error = error
    this.raw = raw
    this.count = count
  }

  /**
   * An invalid packet event from its decode error, payload and strike count
   * @param error underlying decode error
   * @param raw offending frame payload bytes
   * @param count cumulative invalid packet count for this session
   */
  public static of(
    error: DecoderError,
    raw: Uint8Array,
    count: number,
  ): Invalid {
    return new Invalid(error, raw, count)
  }
}
