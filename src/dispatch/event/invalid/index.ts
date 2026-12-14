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
