import type { DecoderError } from '@netifyjs/netify'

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
   * Whether listeners shouldn't hear about it
   */
  public readonly quiet: boolean

  /**
   * @param error underlying decode error
   * @param raw offending frame payload bytes
   * @param count cumulative invalid packet count for this session
   * @param quiet whether listeners shouldn't hear about it
   */
  private constructor(
    error: DecoderError,
    raw: Uint8Array,
    count: number,
    quiet: boolean,
  ) {
    this.reason = error.message
    this.error = error
    this.raw = raw
    this.count = count
    this.quiet = quiet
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
    return new Invalid(error, raw, count, false)
  }

  /**
   * A dropped packet that only a resumable session has to count
   * @param error underlying decode error
   * @param count cumulative invalid packet count for this session
   */
  public static dropped(error: DecoderError, count: number): Invalid {
    return new Invalid(error, new Uint8Array(0), count, true)
  }
}
