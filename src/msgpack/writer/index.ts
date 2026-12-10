import { EncoderError } from '@netifyjs/netify'

/**
 * Bun's native UTF-8 encoder into a byte range
 */
type Utf8Write = (
  this: Uint8Array,
  text: string,
  offset: number,
  length: number,
) => number

/**
 * Where Bun keeps its native UTF-8 encoder
 */
type Utf8Source = {
  /**
   * Encodes text at an offset
   */
  readonly utf8Write: Utf8Write
}

/**
 * Writes plain values as MessagePack into one reused buffer
 * @class
 */
export class MessagePackWriter {
  /**
   * Encodes UTF-8 straight into any Uint8Array
   */
  private static readonly utf8Write: Utf8Write = (
    Buffer.prototype as unknown as Utf8Source
  ).utf8Write

  /**
   * Most lists and maps one value nests
   */
  private static readonly deepest: number = 256

  /**
   * Most bytes one encoded value may take
   */
  private readonly maxFrameLength: number

  /**
   * Bytes written so far, and room for more
   */
  private bytes: Uint8Array

  /**
   * Number view of the buffer
   */
  private view: DataView

  /**
   * Where the next byte goes
   */
  private at: number

  /**
   * Starts with a small buffer that grows up to maxFrameLength
   * @param maxFrameLength most bytes one value may take
   */
  public constructor(maxFrameLength: number = Number.POSITIVE_INFINITY) {
    this.maxFrameLength = maxFrameLength
    this.bytes = new Uint8Array(Math.min(maxFrameLength, 2048))
    this.view = new DataView(this.bytes.buffer)
    this.at = 0
  }

  /**
   * A value's MessagePack, a view the next write reuses
   * @param value plain values, bytes, maps and lists
   */
  public write(value: unknown): Uint8Array {
    this.at = 0
    this.value(value, 0)

    return this.bytes.subarray(0, this.at)
  }

  /**
   * Writes any value
   * @param value what's being written
   * @param depth lists and maps it sits in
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
   * Writes null, bytes, a list or a map
   * @param value an object or null
   * @param depth lists and maps it sits in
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

    if (depth >= MessagePackWriter.deepest) {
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
   * Writes a number as the smallest 32 bit or narrower integer, or a double
   * @param value any number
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
   * Writes a 64 bit number
   * @param value a bigint that fits 64 bits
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
   * Writes text after the smallest header its UTF-8 fits
   * @param value any string
   */
  private string(value: string): void {
    const length = value.length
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

    const size = Buffer.byteLength(value)
    const header = size < 0x20 ? 1 : size < 0x100 ? 2 : size < 0x10000 ? 3 : 5
    this.room(header + size)

    const at = this.at
    this.header(size, header, 0xa0, 0xd9)
    MessagePackWriter.utf8Write.call(this.bytes, value, at + header, size)
    this.at = at + header + size
  }

  /**
   * Writes bytes as bin
   * @param value the bytes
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
   * Writes a list's items
   * @param value the list
   * @param depth lists and maps it sits in
   */
  private list(value: readonly unknown[], depth: number): void {
    this.count(value.length, 0x90, 0xdc)
    for (const item of value) this.value(item, depth + 1)
  }

  /**
   * Writes a plain object's keys and values
   * @param value the object
   * @param depth lists and maps it sits in
   */
  private record(
    value: Readonly<Record<string, unknown>>,
    depth: number,
  ): void {
    let total = 0
    for (const key in value) {
      if (Object.hasOwn(value, key)) total += 1
    }

    this.count(total, 0x80, 0xde)
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue

      this.string(key)
      this.value(value[key], depth + 1)
    }
  }

  /**
   * Writes a Map's keys and values
   * @param value the map
   * @param depth lists and maps it sits in
   */
  private entries(value: ReadonlyMap<unknown, unknown>, depth: number): void {
    this.count(value.size, 0x80, 0xde)
    for (const [key, item] of value) {
      this.value(key, depth + 1)
      this.value(item, depth + 1)
    }
  }

  /**
   * Writes a list or map count in the smallest header that fits
   * @param size items or entries
   * @param fixed the one byte form's base
   * @param wide the two byte count's marker, the four byte one follows it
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
   * Writes a string or bin header at the current spot
   * @param size bytes that follow
   * @param header bytes the header takes
   * @param fixed the one byte form's base, or -1 for none
   * @param narrow the one byte length's marker, the wider ones follow it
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
   * Makes sure the buffer has room for more bytes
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
}
