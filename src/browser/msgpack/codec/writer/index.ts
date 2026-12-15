import { EncoderError } from '@netifyjs/netify/errors'

/**
 * Encodes plain JavaScript values as MessagePack using standard Web APIs
 * @class
 */
export class BrowserMessagePackWriter {
  /**
   * Shared UTF-8 encoder
   */
  private static readonly textEncoder: TextEncoder =
    /* @__PURE__ */ new TextEncoder()

  /**
   * Deepest nesting allowed across arrays and maps
   */
  private static readonly deepest: number = 256

  /**
   * Largest scratch buffer capacity retained across frames
   */
  private static readonly maxRetainedBytes: number = 65536

  /**
   * Maximum encoded byte length
   */
  private readonly maxFrameLength: number

  /**
   * Reused backing buffer
   */
  private bytes: Uint8Array

  /**
   * DataView over the backing buffer
   */
  private view: DataView

  /**
   * Next byte offset to write
   */
  private at: number

  /**
   * @param maxFrameLength maximum bytes one value may take
   */
  public constructor(maxFrameLength: number = Number.POSITIVE_INFINITY) {
    this.maxFrameLength = maxFrameLength
    this.bytes = new Uint8Array(Math.min(maxFrameLength, 2048))
    this.view = new DataView(this.bytes.buffer)
    this.at = 0
  }

  /**
   * Encodes a value into a standalone MessagePack byte array
   * @param value value to encode
   */
  public write(value: unknown): Uint8Array {
    this.at = 0
    try {
      this.value(value, 0)
      return this.bytes.slice(0, this.at)
    } finally {
      this.shrink()
    }
  }

  /**
   * Encodes any supported value
   * @param value value to encode
   * @param depth current container depth
   */
  private value(value: unknown, depth: number): void {
    switch (typeof value) {
      case 'string':
        this.string(value)
        return
      case 'number':
        this.number(value)
        return
      case 'boolean':
        this.room(1)
        this.bytes[this.at++] = value ? 0xc3 : 0xc2
        return
      case 'bigint':
        this.bigint(value)
        return
      case 'undefined':
        this.room(1)
        this.bytes[this.at++] = 0xc0
        return
      case 'object':
        this.object(value, depth)
        return
      default:
        throw new EncoderError('Value has no MessagePack form')
    }
  }

  /**
   * Encodes null, binary bytes, arrays, Maps or plain objects
   * @param value object or null
   * @param depth current container depth
   */
  private object(value: object | null, depth: number): void {
    if (value === null) {
      this.room(1)
      this.bytes[this.at++] = 0xc0
      return
    }

    if (value instanceof Uint8Array) {
      this.blob(value)
      return
    }

    if (depth >= BrowserMessagePackWriter.deepest) {
      throw new EncoderError('Value is too deep')
    }

    if (Array.isArray(value)) {
      this.list(value as readonly unknown[], depth)
      return
    }

    if (value instanceof Map) {
      this.entries(value as ReadonlyMap<unknown, unknown>, depth)
      return
    }

    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      throw new EncoderError('Value has no MessagePack form')
    }

    this.record(value as Readonly<Record<string, unknown>>, depth)
  }

  /**
   * Encodes a number in its narrowest MessagePack integer or float64 form
   * @param value number to encode
   */
  private number(value: number): void {
    if (!Number.isInteger(value) || value < -0x80000000 || value > 0xffffffff) {
      this.room(9)
      const at = this.at
      this.bytes[at] = 0xcb
      this.view.setFloat64(at + 1, value)
      this.at = at + 9
      return
    }

    if (value >= 0) {
      if (value < 0x80) {
        this.room(1)
        this.bytes[this.at++] = value
      } else if (value < 0x100) {
        this.room(2)
        const at = this.at
        this.bytes[at] = 0xcc
        this.bytes[at + 1] = value
        this.at = at + 2
      } else if (value < 0x10000) {
        this.room(3)
        const at = this.at
        this.bytes[at] = 0xcd
        this.view.setUint16(at + 1, value)
        this.at = at + 3
      } else {
        this.room(5)
        const at = this.at
        this.bytes[at] = 0xce
        this.view.setUint32(at + 1, value)
        this.at = at + 5
      }

      return
    }

    if (value >= -0x20) {
      this.room(1)
      this.bytes[this.at++] = value & 0xff
    } else if (value >= -0x80) {
      this.room(2)
      const at = this.at
      this.bytes[at] = 0xd0
      this.view.setInt8(at + 1, value)
      this.at = at + 2
    } else if (value >= -0x8000) {
      this.room(3)
      const at = this.at
      this.bytes[at] = 0xd1
      this.view.setInt16(at + 1, value)
      this.at = at + 3
    } else {
      this.room(5)
      const at = this.at
      this.bytes[at] = 0xd2
      this.view.setInt32(at + 1, value)
      this.at = at + 5
    }
  }

  /**
   * Encodes a 64-bit bigint
   * @param value 64-bit integer
   */
  private bigint(value: bigint): void {
    this.room(9)
    const at = this.at

    if (value >= 0n && value <= 0xffffffffffffffffn) {
      this.bytes[at] = 0xcf
      this.view.setBigUint64(at + 1, value)
    } else if (value < 0n && value >= -0x8000000000000000n) {
      this.bytes[at] = 0xd3
      this.view.setBigInt64(at + 1, value)
    } else {
      throw new EncoderError('Number is out of range')
    }

    this.at = at + 9
  }

  /**
   * Encodes UTF-8 text with the narrowest string header
   * @param value string to encode
   */
  private string(value: string): void {
    const length = value.length
    if (length === 0) {
      this.room(1)
      this.bytes[this.at++] = 0xa0
      return
    }

    const minHeader =
      length < 0x20 ? 1 : length < 0x100 ? 2 : length < 0x10000 ? 3 : 5
    if (this.at + minHeader + length > this.maxFrameLength) {
      throw new EncoderError('Frame is too large')
    }

    if (length <= 48) {
      const header = length < 0x20 ? 1 : 2
      this.room(header + length)
      const bytes = this.bytes
      const at = this.at
      let ascii = true
      for (let index = 0; index < length; index++) {
        const code = value.charCodeAt(index)
        if (code >= 0x80) {
          ascii = false
          break
        }

        bytes[at + header + index] = code
      }

      if (ascii) {
        this.header(length, header, 0xa0, 0xd9)
        this.at = at + header + length
        return
      }
    }

    const at = this.at
    const maxBytes = length * 3
    const reservedHeader =
      maxBytes < 0x20 ? 1 : maxBytes < 0x100 ? 2 : maxBytes < 0x10000 ? 3 : 5
    let offsetHeader =
      at + reservedHeader + length <= this.maxFrameLength
        ? reservedHeader
        : minHeader
    const available = Math.min(
      at + offsetHeader + maxBytes,
      this.maxFrameLength,
    )
    this.room(available - at)

    let encoded = BrowserMessagePackWriter.textEncoder.encodeInto(
      value,
      this.bytes.subarray(at + offsetHeader, available),
    )
    if (encoded.read < length && offsetHeader > minHeader) {
      offsetHeader = minHeader
      encoded = BrowserMessagePackWriter.textEncoder.encodeInto(
        value,
        this.bytes.subarray(at + minHeader, this.maxFrameLength),
      )
    }

    if (encoded.read < length) {
      throw new EncoderError('Frame is too large')
    }

    const size = encoded.written
    const header = size < 0x20 ? 1 : size < 0x100 ? 2 : size < 0x10000 ? 3 : 5
    if (at + header + size > this.maxFrameLength) {
      throw new EncoderError('Frame is too large')
    }

    if (header !== offsetHeader) {
      this.bytes.copyWithin(
        at + header,
        at + offsetHeader,
        at + offsetHeader + size,
      )
    }

    this.header(size, header, 0xa0, 0xd9)
    this.at = at + header + size
  }

  /**
   * Encodes a byte array as MessagePack bin
   * @param value bytes to encode
   */
  private blob(value: Uint8Array): void {
    const size = value.length
    const header = size < 0x100 ? 2 : size < 0x10000 ? 3 : 5
    this.room(header + size)

    const at = this.at
    this.header(size, header, -1, 0xc4)
    this.bytes.set(value, at + header)
    this.at = at + header + size
  }

  /**
   * Encodes an array
   * @param value items to encode
   * @param depth current container depth
   */
  private list(value: readonly unknown[], depth: number): void {
    this.count(value.length, 0x90, 0xdc)
    for (const item of value) this.value(item, depth + 1)
  }

  /**
   * Encodes a plain object as a MessagePack map
   * @param value object to encode
   * @param depth current container depth
   */
  private record(
    value: Readonly<Record<string, unknown>>,
    depth: number,
  ): void {
    const keys = Object.keys(value)
    this.count(keys.length, 0x80, 0xde)
    for (const key of keys) {
      this.string(key)
      this.value(value[key], depth + 1)
    }
  }

  /**
   * Encodes a Map as a MessagePack map
   * @param value map entries to encode
   * @param depth current container depth
   */
  private entries(value: ReadonlyMap<unknown, unknown>, depth: number): void {
    this.count(value.size, 0x80, 0xde)
    for (const [key, item] of value) {
      this.value(key, depth + 1)
      this.value(item, depth + 1)
    }
  }

  /**
   * Writes an array or map count header
   * @param size item count
   * @param fixed one-byte fix prefix
   * @param wide two-byte prefix marker
   */
  private count(size: number, fixed: number, wide: number): void {
    const header = size < 0x10 ? 1 : size < 0x10000 ? 3 : 5
    this.room(header)

    const at = this.at
    if (header === 1) this.bytes[at] = fixed | size
    else if (header === 3) {
      this.bytes[at] = wide
      this.view.setUint16(at + 1, size)
    } else {
      this.bytes[at] = wide + 1
      this.view.setUint32(at + 1, size)
    }

    this.at = at + header
  }

  /**
   * Writes a string or bin header at the current offset
   * @param size payload byte count
   * @param header header byte count
   * @param fixed one-byte fix prefix, or -1
   * @param narrow one-byte length marker
   */
  private header(
    size: number,
    header: number,
    fixed: number,
    narrow: number,
  ): void {
    const bytes = this.bytes
    const at = this.at

    if (header === 1) bytes[at] = fixed | size
    else if (header === 2) {
      bytes[at] = narrow
      bytes[at + 1] = size
    } else if (header === 3) {
      bytes[at] = narrow + 1
      this.view.setUint16(at + 1, size)
    } else {
      bytes[at] = narrow + 2
      this.view.setUint32(at + 1, size)
    }
  }

  /**
   * Ensures capacity for upcoming bytes within the frame limit
   * @param size bytes about to be written
   */
  private room(size: number): void {
    const needed = this.at + size
    if (needed > this.maxFrameLength) {
      throw new EncoderError('Frame is too large')
    }

    if (needed <= this.bytes.length) return

    const grown = new Uint8Array(
      Math.min(this.maxFrameLength, Math.max(needed, 2 * this.bytes.length)),
    )
    grown.set(this.bytes.subarray(0, this.at))
    this.bytes = grown
    this.view = new DataView(grown.buffer)
  }

  /**
   * Releases oversized scratch buffers back down to the retained cap
   */
  private shrink(): void {
    if (this.bytes.length <= BrowserMessagePackWriter.maxRetainedBytes) return

    this.bytes = new Uint8Array(
      Math.min(this.maxFrameLength, BrowserMessagePackWriter.maxRetainedBytes),
    )
    this.view = new DataView(this.bytes.buffer)
  }
}
