import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import { JsonField } from '../../../../field/json/index.ts'

/**
 * JSON text sizing, parsing and delimiter framing for browser sockets
 * @class
 */
export class JsonFraming {
  /**
   * Shared UTF-8 encoder
   */
  private static readonly textEncoder: TextEncoder =
    /* @__PURE__ */ new TextEncoder()

  /**
   * Shared fatal UTF-8 decoder
   */
  private static readonly textDecoder: TextDecoder =
    /* @__PURE__ */ new TextDecoder('utf-8', {
      /**
       * Rejects malformed byte sequences
       */
      fatal: true,
      /**
       * Keeps a leading byte order mark
       */
      ignoreBOM: true,
    })

  /**
   * Deepest JSON nesting allowed on decode
   */
  private static readonly deepest: number = 256

  /**
   * Maximum frame byte length
   */
  private readonly maxFrameLength: number

  /**
   * Delimiter byte used inside RPC envelopes
   */
  private readonly delimiter: number

  /**
   * @param maxFrameLength maximum frame byte length
   * @param delimiter RPC inner delimiter byte
   */
  public constructor(maxFrameLength: number, delimiter: number) {
    this.maxFrameLength = maxFrameLength
    this.delimiter = delimiter
  }

  /**
   * Serialises a plain object and enforces the UTF-8 byte limit
   * @param record wire object to serialise
   */
  public encode(record: Readonly<Record<string, unknown>>): string {
    const text = this.stringify(record)
    if (
      text.length * 3 > this.maxFrameLength &&
      JsonFraming.textEncoder.encode(text).length > this.maxFrameLength
    ) {
      throw new EncoderError('Frame is too large')
    }

    return text
  }

  /**
   * Serialises a plain object with its trailing stream delimiter
   * @param record wire object to serialise
   */
  public frameInner(record: Readonly<Record<string, unknown>>): Uint8Array {
    const body = JsonFraming.textEncoder.encode(this.stringify(record))
    if (body.length > this.maxFrameLength) {
      throw new EncoderError('Frame is too large')
    }

    const framed = new Uint8Array(body.length + 1)
    framed.set(body, 0)
    framed[body.length] = this.delimiter
    return framed
  }

  /**
   * Strips and checks the stream delimiter on an inner RPC payload
   * @param bytes raw inner envelope bytes
   */
  public unframeInner(bytes: Uint8Array): Uint8Array {
    const size = bytes.length
    if (size < 2 || bytes[size - 1] !== this.delimiter) {
      throw new DecoderError('Packet is invalid')
    }

    let contentEnd = size - 1
    if (this.delimiter === 0x0a && bytes[contentEnd - 1] === 0x0d) {
      contentEnd -= 1
    }

    if (contentEnd === 0 || contentEnd > this.maxFrameLength) {
      throw new DecoderError(
        contentEnd === 0 ? 'Packet is invalid' : 'Frame is too large',
      )
    }

    for (let index = 0; index < contentEnd; index++) {
      if (bytes[index] === this.delimiter) {
        throw new DecoderError('Packet is invalid')
      }
    }

    return bytes.subarray(0, contentEnd)
  }

  /**
   * Validates size, UTF-8, nesting depth and top-level object shape
   * @param data inbound text or UTF-8 bytes
   */
  public parse(data: string | Uint8Array): Record<string, unknown> {
    const text = this.toText(data)
    JsonField.scan(text, JsonFraming.deepest, 'Packet is too deep')

    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch (cause) {
      throw new DecoderError('Packet is invalid', { cause })
    }

    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new DecoderError('Packet is invalid')
    }

    return raw as Record<string, unknown>
  }

  /**
   * Serialises an object and checks its lower-bound UTF-16 length
   * @param record wire object to serialise
   */
  private stringify(record: Readonly<Record<string, unknown>>): string {
    const text = JSON.stringify(record)
    if (text.length > this.maxFrameLength) {
      throw new EncoderError('Frame is too large')
    }

    return text
  }

  /**
   * Converts inbound text or bytes to a size-checked string
   * @param data inbound text or UTF-8 bytes
   */
  private toText(data: string | Uint8Array): string {
    if (typeof data === 'string') {
      if (data.length > this.maxFrameLength) {
        throw new DecoderError('Frame is too large')
      }

      if (
        data.length * 3 > this.maxFrameLength &&
        JsonFraming.textEncoder.encode(data).length > this.maxFrameLength
      ) {
        throw new DecoderError('Frame is too large')
      }

      return data
    }

    if (data.length > this.maxFrameLength) {
      throw new DecoderError('Frame is too large')
    }

    try {
      return JsonFraming.textDecoder.decode(data)
    } catch (cause) {
      throw new DecoderError('Text is invalid', { cause })
    }
  }
}
