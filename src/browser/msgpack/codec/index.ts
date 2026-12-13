import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

/**
 * Reads MessagePack bytes into plain JavaScript values using standard Web APIs
 * @class
 */
export class BrowserMessagePackReader {
  /**
   * Shared fatal UTF-8 decoder
   */
  private static readonly textDecoder: TextDecoder =
    /* @__PURE__ */ new TextDecoder('utf-8', {
      /**
       * Rejects malformed byte sequences
       */
      fatal: true,
    })

  /**
   * Empty byte array used outside a decode
   */
  private static readonly empty: Uint8Array = /* @__PURE__ */ new Uint8Array(0)

  /**
   * Deepest nesting allowed across arrays and maps
   */
  private static readonly deepest: number = 256

  /**
   * Largest scratch buffer capacity retained across frames
   */
  private static readonly maxRetainedBytes: number = 65536

  /**
   * Shared 8-byte scratch array for float and 64-bit reads
   */
  private static readonly scratchBytes: Uint8Array =
    /* @__PURE__ */ new Uint8Array(8)

  /**
   * DataView over the shared scratch array
   */
  private static readonly scratchView: DataView = /* @__PURE__ */ new DataView(
    BrowserMessagePackReader.scratchBytes.buffer,
  )

  /**
   * Active byte array being read
   */
  private bytes: Uint8Array

  /**
   * Next byte offset to read
   */
  private at: number

  /**
   * Exclusive end offset of the current value
   */
  private limit: number

  /**
   * Starts with nothing to read
   */
  public constructor() {
    this.bytes = BrowserMessagePackReader.empty
    this.at = 0
    this.limit = 0
  }

  /**
   * Decodes one complete MessagePack value
   * @param bytes full encoded value
   */
  public read(bytes: Uint8Array): unknown {
    return this.readRange(bytes, 0, bytes.length)
  }

  /**
   * Decodes one MessagePack value from a byte range
   * @param bytes backing byte array
   * @param start first byte offset
   * @param end exclusive end offset
   */
  public readRange(bytes: Uint8Array, start: number, end: number): unknown {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      end > bytes.length
    ) {
      throw new DecoderError('Packet is invalid')
    }

    this.bytes = bytes
    this.at = start
    this.limit = end

    try {
      const value = this.value(0)
      if (this.at !== end) throw new DecoderError('Packet is invalid')

      return value
    } finally {
      this.bytes = BrowserMessagePackReader.empty
    }
  }

  /**
   * Reads the next MessagePack value
   * @param depth current container depth
   */
  private value(depth: number): unknown {
    const at = this.at
    if (at >= this.limit) throw new DecoderError('Packet is invalid')

    const head = this.bytes[at] ?? 0
    this.at = at + 1
    if (head < 0x80) return head
    if (head >= 0xe0) return head - 0x100
    if (head < 0x90) return this.record(head & 0x0f, depth)
    if (head < 0xa0) return this.list(head & 0x0f, depth)
    if (head < 0xc0) return this.string(head & 0x1f)

    switch (head) {
      case 0xc0:
        return null
      case 0xc2:
        return false
      case 0xc3:
        return true
      case 0xc4:
        return this.blob(this.size(1))
      case 0xc5:
        return this.blob(this.size(2))
      case 0xc6:
        return this.blob(this.size(4))
      case 0xca:
        return this.load(4).getFloat32(0)
      case 0xcb:
        return this.load(8).getFloat64(0)
      case 0xcc:
        return this.size(1)
      case 0xcd:
        return this.size(2)
      case 0xce:
        return this.size(4)
      case 0xcf:
        return BrowserMessagePackReader.narrow(this.load(8).getBigUint64(0))
      case 0xd0:
        return (this.size(1) << 24) >> 24
      case 0xd1:
        return (this.size(2) << 16) >> 16
      case 0xd2:
        return this.size(4) | 0
      case 0xd3:
        return BrowserMessagePackReader.narrow(this.load(8).getBigInt64(0))
      case 0xd9:
        return this.string(this.size(1))
      case 0xda:
        return this.string(this.size(2))
      case 0xdb:
        return this.string(this.size(4))
      case 0xdc:
        return this.list(this.size(2), depth)
      case 0xdd:
        return this.list(this.size(4), depth)
      case 0xde:
        return this.record(this.size(2), depth)
      case 0xdf:
        return this.record(this.size(4), depth)
      case 0xc1:
        throw new DecoderError('Packet is invalid')
      default:
        throw new DecoderError('Extension is not allowed')
    }
  }

  /**
   * Narrows a 64-bit bigint to a number if it fits safe integer precision
   * @param value decoded 64-bit integer
   */
  private static narrow(value: bigint): number | bigint {
    return value >= -9007199254740991n && value <= 9007199254740991n
      ? Number(value)
      : value
  }

  /**
   * Reads a big-endian unsigned integer of 1, 2 or 4 bytes
   * @param width width in bytes
   */
  private size(width: 1 | 2 | 4): number {
    const bytes = this.bytes
    const at = this.at
    if (at + width > this.limit) throw new DecoderError('Packet is invalid')

    this.at = at + width
    if (width === 1) return bytes[at] ?? 0
    if (width === 2) return ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0)

    return (
      ((bytes[at] ?? 0) * 0x1000000 +
        (((bytes[at + 1] ?? 0) << 16) |
          ((bytes[at + 2] ?? 0) << 8) |
          (bytes[at + 3] ?? 0))) >>>
      0
    )
  }

  /**
   * Copies 4 or 8 bytes into scratch memory and returns its DataView
   * @param width width in bytes
   */
  private load(width: 4 | 8): DataView {
    const at = this.at
    if (at + width > this.limit) {
      throw new DecoderError('Packet is invalid')
    }

    const bytes = this.bytes
    const scratch = BrowserMessagePackReader.scratchBytes
    scratch[0] = bytes[at] ?? 0
    scratch[1] = bytes[at + 1] ?? 0
    scratch[2] = bytes[at + 2] ?? 0
    scratch[3] = bytes[at + 3] ?? 0
    if (width === 8) {
      scratch[4] = bytes[at + 4] ?? 0
      scratch[5] = bytes[at + 5] ?? 0
      scratch[6] = bytes[at + 6] ?? 0
      scratch[7] = bytes[at + 7] ?? 0
    }

    this.at = at + width
    return BrowserMessagePackReader.scratchView
  }

  /**
   * Reads UTF-8 text of a known byte length
   * @param size byte count
   */
  private string(size: number): string {
    const at = this.at
    const end = at + size
    if (end > this.limit) throw new DecoderError('Packet is invalid')

    this.at = end
    if (size === 0) return ''

    if (size <= 48) {
      const bytes = this.bytes
      let text = ''
      let ascii = true
      for (let index = at; index < end; index++) {
        const byte = bytes[index] ?? 0
        if (byte >= 0x80) {
          ascii = false
          break
        }

        text += String.fromCharCode(byte)
      }

      if (ascii) return text
    }

    try {
      return BrowserMessagePackReader.textDecoder.decode(
        this.bytes.subarray(at, end),
      )
    } catch (cause) {
      throw new DecoderError('Text is invalid', { cause })
    }
  }

  /**
   * Reads a standalone copy of binary bytes
   * @param size byte count
   */
  private blob(size: number): Uint8Array {
    const at = this.at
    const end = at + size
    if (end > this.limit) throw new DecoderError('Packet is invalid')

    this.at = end
    return this.bytes.slice(at, end)
  }

  /**
   * Reads a MessagePack array
   * @param count number of elements
   * @param depth current container depth
   */
  private list(count: number, depth: number): unknown[] {
    if (depth >= BrowserMessagePackReader.deepest) {
      throw new DecoderError('Packet is too deep')
    }

    if (count > this.limit - this.at) {
      throw new DecoderError('Packet is invalid')
    }

    const items = new Array<unknown>(count)
    for (let index = 0; index < count; index++) {
      items[index] = this.value(depth + 1)
    }

    return items
  }

  /**
   * Reads a MessagePack map into a plain object
   * @param count number of entries
   * @param depth current container depth
   */
  private record(count: number, depth: number): Record<string, unknown> {
    if (depth >= BrowserMessagePackReader.deepest) {
      throw new DecoderError('Packet is too deep')
    }

    if (2 * count > this.limit - this.at) {
      throw new DecoderError('Packet is invalid')
    }

    const record: Record<string, unknown> = {}
    for (let index = 0; index < count; index++) {
      const key = this.key()
      if (Object.hasOwn(record, key)) throw new DecoderError('Key is repeated')

      record[key] = this.value(depth + 1)
    }

    return record
  }

  /**
   * Reads a map key as a string
   */
  private key(): string {
    if (this.at >= this.limit) throw new DecoderError('Packet is invalid')

    const head = this.bytes[this.at] ?? 0
    if ((head & 0xe0) === 0xa0) {
      this.at += 1
      return this.checked(this.string(head & 0x1f))
    }

    if (!BrowserMessagePackReader.keyed(head)) {
      throw new DecoderError('Key is invalid')
    }

    const raw = this.value(0)
    return typeof raw === 'string' ? this.checked(raw) : String(raw)
  }

  /**
   * Whether a leading byte represents a valid map key
   * @param head leading format byte
   */
  private static keyed(head: number): boolean {
    return (
      head < 0x80 ||
      head >= 0xe0 ||
      (head >= 0xcc && head <= 0xd3) ||
      (head >= 0xd9 && head <= 0xdb)
    )
  }

  /**
   * Rejects prototype-polluting map keys
   * @param key decoded key string
   */
  private checked(key: string): string {
    if (key === '__proto__') throw new DecoderError('Key is invalid')

    return key
  }
}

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
    if (this.at + 1 + length > this.maxFrameLength) {
      throw new EncoderError('Frame is too large')
    }

    if (length <= 48) {
      const header = length < 0x20 ? 1 : 2
      if (this.at + header + length <= this.maxFrameLength) {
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
    }

    const encoded = BrowserMessagePackWriter.textEncoder.encode(value)
    const size = encoded.length
    const header = size < 0x20 ? 1 : size < 0x100 ? 2 : size < 0x10000 ? 3 : 5
    this.room(header + size)

    const at = this.at
    this.header(size, header, 0xa0, 0xd9)
    this.bytes.set(encoded, at + header)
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
