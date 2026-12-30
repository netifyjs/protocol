import { DecoderError, type HandlerContext } from '@netifyjs/netify'

import { Invalid } from '../../../session/event/index.ts'
import type { Protocol } from '../../base/index.ts'
import type { InvalidRecorder } from '../recorder/index.ts'
import { ByteCopy } from '../../../format/bytes/copy/index.ts'

/**
 * Tracks invalid inbound packet counts and applies protocol invalid policies
 * @class
 */
export class CodecInvalid {
  /**
   * Cumulative invalid inbound packets seen before session binding
   */
  private hits: number

  /**
   * Session invalid-packet counter shared across codec and RPC, or null
   */
  private recorder: InvalidRecorder | null

  /**
   * Initialises local invalid-packet tracking
   */
  public constructor() {
    this.hits = 0
    this.recorder = null
  }

  /**
   * Binds a session counter and returns hits recorded prior to binding
   * @param recorder session counter to increment on invalid frames
   */
  public bind(recorder: InvalidRecorder): number {
    this.recorder = recorder
    const previous = this.hits
    this.hits = 0
    return previous
  }

  /**
   * Applies the invalid-packet policy to a failed framed stream packet
   * @param protocol owning wire protocol
   * @param handshaking whether the connection is still handshaking
   * @param error decode error raised for the frame
   * @param bytes backing array holding the offending frame
   * @param from first byte of the offending frame
   * @param to index just past the offending frame
   * @param framed whether a stream length header precedes the payload
   * @param emit callback invoked for emitted invalid events
   */
  public stream(
    protocol: Protocol,
    handshaking: boolean,
    error: DecoderError,
    bytes: Uint8Array,
    from: number,
    to: number,
    framed: boolean,
    emit: (packet: Invalid) => void,
  ): void {
    if (handshaking) throw error

    const policy = protocol.policyFor(error, bytes.subarray(from, to), framed)
    if (policy.action === 'close') throw error

    const count = this.recordHit()
    if (policy.action === 'emit') {
      emit(Invalid.of(error, ByteCopy.of(bytes, from, to), count))
    } else if (protocol.resume !== null) {
      emit(Invalid.dropped(error, count))
    }

    if (policy.maxPerSession > 0 && count >= policy.maxPerSession) {
      throw new DecoderError('Too many invalid packets')
    }
  }

  /**
   * Applies the invalid-packet policy to a single WebSocket message, or null
   * @param context pipeline context for the connection
   * @param protocol owning wire protocol
   * @param handshaking whether the connection is still handshaking
   * @param error decode error raised for the message
   * @param bytes backing array holding the offending message
   * @param from first byte of the offending message
   * @param to index just past the offending message
   * @param framed whether a stream length header precedes the payload
   */
  public message(
    context: HandlerContext,
    protocol: Protocol,
    handshaking: boolean,
    error: unknown,
    bytes: Uint8Array,
    from: number,
    to: number,
    framed: boolean,
  ): DecoderError | null {
    if (!(error instanceof DecoderError)) {
      return new DecoderError('Decoding failed', { cause: error })
    }

    if (handshaking) return error

    const policy = protocol.policyFor(error, bytes.subarray(from, to), framed)
    if (policy.action === 'close') return error

    const count = this.recordHit()
    if (policy.action === 'emit') {
      context.fireChannelRead(
        Invalid.of(error, ByteCopy.of(bytes, from, to), count),
      )
    } else if (protocol.resume !== null) {
      context.fireChannelRead(Invalid.dropped(error, count))
    }

    if (policy.maxPerSession > 0 && count >= policy.maxPerSession) {
      return new DecoderError('Too many invalid packets')
    }

    return null
  }

  /**
   * Increments the shared session invalid counter, or the local fallback
   */
  private recordHit(): number {
    if (this.recorder !== null) {
      return this.recorder.recordInvalid()
    }

    this.hits += 1
    return this.hits
  }
}
