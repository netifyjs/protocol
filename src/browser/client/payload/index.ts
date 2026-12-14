import { DecoderError } from '@netifyjs/netify/errors'

import type { BrowserWire } from '../../terms/wire/index.ts'

/**
 * Normalises WebSocket message payloads and decodes them through a wire protocol
 * @class
 */
export class PayloadDecoder {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Converts raw WebSocket message data into a decoded packet
   * @param protocol active wire protocol
   * @param raw event data from WebSocket
   */
  public static decode(protocol: BrowserWire, raw: unknown): object {
    const payload = PayloadDecoder.normalise(raw)
    if (payload === null) {
      throw new DecoderError('Message payload is unsupported')
    }

    if (!protocol.binary && typeof payload !== 'string') {
      throw new DecoderError('Message is not text')
    }

    try {
      return protocol.decode(payload)
    } catch (cause) {
      if (cause instanceof Error) throw cause
      throw new DecoderError('Decoding failed', { cause })
    }
  }

  /**
   * Converts WebSocket message data into string or Uint8Array, or null
   * @param raw event data from WebSocket
   */
  private static normalise(raw: unknown): string | Uint8Array | null {
    if (typeof raw === 'string') return raw
    if (raw instanceof Uint8Array) return raw
    if (raw instanceof ArrayBuffer) return new Uint8Array(raw)
    if (ArrayBuffer.isView(raw)) {
      return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
    }

    return null
  }
}
