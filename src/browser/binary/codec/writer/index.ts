import { EncoderError } from '@netifyjs/netify/errors'

import type { PrefixSize } from '../../../../field/text/index.ts'
import type { BrowserEndian } from '../../../terms/endian/index.ts'

/**
 * Writes binary packet fields into a growing byte array using standard Web APIs
 * @class
 */
export class BrowserBinaryWriter {
  /**
   * Shared UTF-8 encoder
   */
  private static readonly textEncoder: TextEncoder =
    /* @__PURE__ */ new TextEncoder()

  /**
   * Largest scratch buffer capacity retained across frames
   */
  private static readonly maxRetainedBytes: number = 65536

  /**
   * Largest count each prefix width holds
   */
  private static readonly largest: Readonly<Record<PrefixSize, number>> = {
    1: 0xff,
    2: 0xffff,
    4: 0xffffffff,
  }

  /**
   * Maximum bytes one packet may take
   */
  private readonly limit: number

  /**
   * Whether multi-byte numbers are little endian
   */
  private readonly little: boolean

  /**
   * Backing buffer that grows as needed
   */
  private buffer: Uint8Array

  /**
   * Lazy DataView over the backing buffer
   */
  private view: DataView | null

  /**
   * Next byte offset to write
   */
  private position: number

  /**
   * @param limit maximum bytes one packet may take
   * @param endian byte order of every number
   */
  public constructor(limit: number, endian: BrowserEndian) {
    this.limit = limit
    this.little = endian === 'little'
    this.buffer = new Uint8Array(Math.min(limit, 256))
    this.view = null
    this.position = 0
  }

  /**
   * Total bytes written so far
   */
  public get length(): number {
    return this.position
  }

  /**
   * Starts a fresh frame with room reserved for its header
   * @param header header byte count
   */
  public start(header: number): void {
    this.shrink()
    this.position = 0
    this.room(header)
  }

  /**
   * Returns a standalone copy of the written frame
   */
  public copy(): Uint8Array {
    const result = this.buffer.slice(0, this.position)
    this.shrink()
    return result
  }

  /**
   * Releases oversized scratch buffers back down to the retained cap
   */
  public shrink(): void {
    if (this.buffer.length <= BrowserBinaryWriter.maxRetainedBytes) return

    this.buffer = new Uint8Array(
      Math.min(this.limit, BrowserBinaryWriter.maxRetainedBytes),
    )
    this.view = null
  }

  /**
   * Backfills a 1, 2 or 4 byte unsigned integer at a header offset
   * @param at target byte offset
   * @param size width in bytes
   * @param value unsigned integer to store
   */
  public put(at: number, size: 1 | 2 | 4, value: number): void {
    if (size === 1) this.buffer[at] = value
    else if (size === 2) this.two(at, value)
    else this.four(at, value)
  }

  /**
   * A signed 8-bit integer
   * @param value integer to write
   */
  public int8(value: number): this {
    const at = this.room(1)
    this.buffer[at] = value
    return this
  }

  /**
   * An unsigned 8-bit integer
   * @param value byte to write
   */
  public uint8(value: number): this {
    const at = this.room(1)
    this.buffer[at] = value
    return this
  }

  /**
   * A boolean byte
   * @param value flag to write
   */
  public boolean(value: boolean): this {
    return this.uint8(value ? 1 : 0)
  }

  /**
   * A signed 16-bit integer
   * @param value integer to write
   */
  public int16(value: number): this {
    this.two(this.room(2), value)
    return this
  }

  /**
   * An unsigned 16-bit integer
   * @param value integer to write
   */
  public uint16(value: number): this {
    this.two(this.room(2), value)
    return this
  }

  /**
   * A signed 32-bit integer
   * @param value integer to write
   */
  public int32(value: number): this {
    this.four(this.room(4), value)
    return this
  }

  /**
   * An unsigned 32-bit integer
   * @param value integer to write
   */
  public uint32(value: number): this {
    this.four(this.room(4), value)
    return this
  }

  /**
   * A signed 64-bit integer
   * @param value bigint to write
   */
  public int64(value: bigint): this {
    const at = this.room(8)
    this.data.setBigInt64(at, value, this.little)
    return this
  }

  /**
   * An unsigned 64-bit integer
   * @param value bigint to write
   */
  public uint64(value: bigint): this {
    const at = this.room(8)
    this.data.setBigUint64(at, value, this.little)
    return this
  }

  /**
   * A 32-bit float
   * @param value float to write
   */
  public float32(value: number): this {
    const at = this.room(4)
    this.data.setFloat32(at, value, this.little)
    return this
  }

  /**
   * A 64-bit float
   * @param value float to write
   */
  public float64(value: number): this {
    const at = this.room(8)
    this.data.setFloat64(at, value, this.little)
    return this
  }

  /**
   * An unsigned varint
   * @param value non-negative safe integer
   */
  public varUint(value: number): this {
    if (value >>> 0 === value) {
      if (value < 0x80) {
        const at = this.room(1)
        this.buffer[at] = value
        return this
      }

      if (value < 0x4000) {
        const at = this.room(2)
        const buffer = this.buffer
        buffer[at] = (value & 0x7f) | 0x80
        buffer[at + 1] = value >>> 7
        return this
      }

      if (value < 0x200000) {
        const at = this.room(3)
        const buffer = this.buffer
        buffer[at] = (value & 0x7f) | 0x80
        buffer[at + 1] = ((value >>> 7) & 0x7f) | 0x80
        buffer[at + 2] = value >>> 14
        return this
      }

      if (value < 0x10000000) {
        const at = this.room(4)
        const buffer = this.buffer
        buffer[at] = (value & 0x7f) | 0x80
        buffer[at + 1] = ((value >>> 7) & 0x7f) | 0x80
        buffer[at + 2] = ((value >>> 14) & 0x7f) | 0x80
        buffer[at + 3] = value >>> 21
        return this
      }

      const at = this.room(5)
      const buffer = this.buffer
      buffer[at] = (value & 0x7f) | 0x80
      buffer[at + 1] = ((value >>> 7) & 0x7f) | 0x80
      buffer[at + 2] = ((value >>> 14) & 0x7f) | 0x80
      buffer[at + 3] = ((value >>> 21) & 0x7f) | 0x80
      buffer[at + 4] = value >>> 28
      return this
    }

    if (!Number.isSafeInteger(value) || value < 0) {
      throw new EncoderError('Varint is out of range')
    }

    let rest = value
    while (rest > 0x7f) {
      const at = this.room(1)
      this.buffer[at] = (rest % 0x80) | 0x80
      rest = Math.floor(rest / 0x80)
    }

    const at = this.room(1)
    this.buffer[at] = rest
    return this
  }

  /**
   * A zigzag signed varint
   * @param value safe integer
   */
  public varInt(value: number): this {
    if ((value | 0) === value) {
      return this.varUint(((value << 1) ^ (value >> 31)) >>> 0)
    }

    if (!Number.isSafeInteger(value)) {
      throw new EncoderError('Varint is out of range')
    }

    if (value >= -4_503_599_627_370_496 && value <= 4_503_599_627_370_495) {
      return this.varUint(value < 0 ? -value * 2 - 1 : value * 2)
    }

    let rest = value < 0 ? -BigInt(value) * 2n - 1n : BigInt(value) * 2n
    while (rest > 0x7fn) {
      const at = this.room(1)
      this.buffer[at] = Number(rest & 0x7fn) | 0x80
      rest >>= 7n
    }

    const at = this.room(1)
    this.buffer[at] = Number(rest)
    return this
  }

  /**
   * A length prefix of 1, 2 or 4 bytes
   * @param prefix width in bytes
   * @param value count to write
   */
  public size(prefix: PrefixSize, value: number): this {
    if (value > BrowserBinaryWriter.largest[prefix]) {
      throw new EncoderError('Length is too large')
    }

    this.put(this.room(prefix), prefix, value)
    return this
  }

  /**
   * Length-prefixed UTF-8 text
   * @param value text to write
   * @param prefix width of the byte length prefix
   */
  public string(value: string, prefix: PrefixSize = 2): this {
    const length = value.length
    if (length === 0) return this.size(prefix, 0)

    const start = this.position
    const at = this.room(prefix + length)
    const buffer = this.buffer
    const body = at + prefix
    let index = 0

    for (; index < length; index++) {
      const code = value.charCodeAt(index)
      if (code > 0x7f) break
      buffer[body + index] = code
    }

    if (index === length) {
      if (length > BrowserBinaryWriter.largest[prefix]) {
        this.position = start
        throw new EncoderError('Length is too large')
      }

      this.put(start, prefix, length)
      return this
    }

    const maxBytes = index + (length - index) * 3
    const available = Math.min(body + maxBytes, this.limit)
    if (available > this.buffer.length) this.grow(available)

    const tail = index === 0 ? value : value.slice(index)
    const encoded = BrowserBinaryWriter.textEncoder.encodeInto(
      tail,
      this.buffer.subarray(body + index, available),
    )
    if (encoded.read < tail.length) {
      this.position = start
      throw new EncoderError('Packet is too large')
    }

    const total = index + encoded.written
    if (total > BrowserBinaryWriter.largest[prefix]) {
      this.position = start
      throw new EncoderError('Length is too large')
    }

    this.put(start, prefix, total)
    this.position = body + total
    return this
  }

  /**
   * Length-prefixed raw bytes
   * @param value bytes to copy
   * @param prefix width of the byte length prefix
   */
  public blob(value: Uint8Array, prefix: PrefixSize = 2): this {
    return this.size(prefix, value.length).bytes(value)
  }

  /**
   * Raw bytes with no length prefix
   * @param value bytes to copy
   */
  public bytes(value: Uint8Array): this {
    const at = this.room(value.length)
    this.buffer.set(value, at)
    return this
  }

  /**
   * Lazy DataView over the backing buffer
   */
  private get data(): DataView {
    if (this.view !== null) return this.view

    const view = new DataView(
      this.buffer.buffer,
      this.buffer.byteOffset,
      this.buffer.byteLength,
    )
    this.view = view
    return view
  }

  /**
   * Stores a 16-bit integer in the configured byte order
   * @param at target offset
   * @param value integer to write
   */
  private two(at: number, value: number): void {
    const buffer = this.buffer
    if (this.little) {
      buffer[at] = value
      buffer[at + 1] = value >>> 8
      return
    }

    buffer[at] = value >>> 8
    buffer[at + 1] = value
  }

  /**
   * Stores a 32-bit integer in the configured byte order
   * @param at target offset
   * @param value integer to write
   */
  private four(at: number, value: number): void {
    const buffer = this.buffer
    if (this.little) {
      buffer[at] = value
      buffer[at + 1] = value >>> 8
      buffer[at + 2] = value >>> 16
      buffer[at + 3] = value >>> 24
      return
    }

    buffer[at] = value >>> 24
    buffer[at + 1] = value >>> 16
    buffer[at + 2] = value >>> 8
    buffer[at + 3] = value
  }

  /**
   * Reserves bytes and returns their start offset
   * @param size number of bytes needed
   */
  private room(size: number): number {
    const at = this.position
    const end = at + size
    if (end > this.buffer.length) this.grow(end)

    this.position = end
    return at
  }

  /**
   * Expands the backing buffer up to the packet limit
   * @param needed minimum required length
   */
  private grow(needed: number): void {
    if (needed > this.limit) {
      throw new EncoderError('Packet is too large')
    }

    const next = new Uint8Array(
      Math.min(this.limit, Math.max(needed, this.buffer.length * 2)),
    )
    next.set(this.buffer.subarray(0, this.position))
    this.buffer = next
    this.view = null
  }
}
