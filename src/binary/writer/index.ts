import { ByteBuf, EncoderError, type Endian } from '@netifyjs/netify'

import type { PrefixSize } from '../../field/text/index.ts'

/**
 * Writes UTF-8 straight into a byte array
 */
type Utf8Write = (
  this: Uint8Array,
  text: string,
  offset: number,
  length: number,
) => number

/**
 * Where Bun keeps its native UTF-8 writer
 */
type Utf8Source = {
  /**
   * Writes text at an offset
   */
  readonly utf8Write: Utf8Write
}

/**
 * Writes the fields of one packet into its own reused buffer or into room made for it
 * @class
 */
export class PacketWriter {
  /**
   * Largest length each prefix holds
   */
  private static readonly largest: Readonly<Record<PrefixSize, number>> = {
    1: 0xff,
    2: 0xffff,
    4: 0xffffffff,
  }

  /**
   * Bun's native UTF-8 writer on plain byte arrays
   */
  private static readonly utf8Write: Utf8Write = (
    Buffer.prototype as unknown as Utf8Source
  ).utf8Write

  /**
   * Most bytes one packet can take
   */
  private readonly limit: number

  /**
   * Whether numbers go least significant byte first
   */
  private readonly little: boolean

  /**
   * Its own buffer, grown as packets need
   */
  private own: Uint8Array

  /**
   * Numbers view over its own buffer, built lazily
   */
  private ownView: DataView | null

  /**
   * Where the packet is being written
   */
  private buffer: Uint8Array

  /**
   * Numbers view over the same bytes, built lazily
   */
  private view: DataView | null

  /**
   * Where the packet started
   */
  private origin: number

  /**
   * Where the next byte goes
   */
  private position: number

  /**
   * Index the packet can't pass
   */
  private end: number

  /**
   * Whether it's writing into room someone else made
   */
  private borrowed: boolean

  /**
   * @param limit most bytes one packet can take
   * @param endian byte order of every number
   */
  public constructor(limit: number, endian: Endian) {
    this.limit = limit
    this.little = endian === 'little'
    this.own = new Uint8Array(Math.min(limit, 256))
    this.ownView = null
    this.buffer = this.own
    this.view = null
    this.origin = 0
    this.position = 0
    this.end = this.own.length
    this.borrowed = false
  }

  /**
   * Bytes written since the packet started
   */
  public get length(): number {
    return this.position - this.origin
  }

  /**
   * A copy of the packet written into its own buffer
   */
  public copy(): Uint8Array {
    return this.own.slice(0, this.position)
  }

  /**
   * Zero-copy view of bytes written into its own buffer from an offset
   * @param start first byte offset
   */
  public slice(start = 0): Uint8Array {
    return this.own.subarray(start, this.position)
  }

  /**
   * Starts a packet in its own buffer, leaving room for a header
   * @param header bytes kept free in front
   */
  public start(header: number): void {
    this.buffer = this.own
    this.view = this.ownView
    this.origin = 0
    this.position = header
    this.end = this.own.length
    this.borrowed = false
  }

  /**
   * Starts a packet in room someone else made, leaving room for a header
   * @param target where the room is
   * @param offset where the packet starts
   * @param size bytes of room
   * @param header bytes kept free in front
   */
  public into(
    target: Uint8Array,
    offset: number,
    size: number,
    header: number,
  ): void {
    if (target !== this.buffer) {
      this.buffer = target
      this.view = null
    }

    this.origin = offset
    this.position = offset + header
    this.end = offset + size
    this.borrowed = true
  }

  /**
   * Detaches any borrowed buffer and restores the writer's own buffer
   */
  public release(): void {
    this.buffer = this.own
    this.view = this.ownView
    this.origin = 0
    this.position = 0
    this.end = this.own.length
    this.borrowed = false
  }

  /**
   * Fills in bytes that were kept free
   * @param at where the number goes
   * @param size how many bytes it takes
   * @param value what to write
   */
  public put(at: number, size: 1 | 2 | 4, value: number): void {
    const index = this.origin + at
    if (size === 1) this.buffer[index] = value
    else if (size === 2) this.two(index, value)
    else this.four(index, value)
  }

  /**
   * A signed byte
   * @param value a small signed number
   */
  public int8(value: number): this {
    const at = this.room(1)
    this.buffer[at] = value
    return this
  }

  /**
   * An unsigned byte
   * @param value the byte
   */
  public uint8(value: number): this {
    const at = this.room(1)
    this.buffer[at] = value
    return this
  }

  /**
   * A byte that's 1 for true
   * @param value the flag
   */
  public boolean(value: boolean): this {
    return this.uint8(value ? 1 : 0)
  }

  /**
   * A signed 16 bit number
   * @param value the number
   */
  public int16(value: number): this {
    this.two(this.room(2), value)
    return this
  }

  /**
   * An unsigned 16 bit number
   * @param value the number
   */
  public uint16(value: number): this {
    this.two(this.room(2), value)
    return this
  }

  /**
   * A signed 32 bit number
   * @param value the number
   */
  public int32(value: number): this {
    this.four(this.room(4), value)
    return this
  }

  /**
   * An unsigned 32 bit number
   * @param value the number
   */
  public uint32(value: number): this {
    this.four(this.room(4), value)
    return this
  }

  /**
   * A signed 64 bit number
   * @param value the number
   */
  public int64(value: bigint): this {
    const at = this.room(8)
    this.data.setBigInt64(at, value, this.little)
    return this
  }

  /**
   * An unsigned 64 bit number
   * @param value the number
   */
  public uint64(value: bigint): this {
    const at = this.room(8)
    this.data.setBigUint64(at, value, this.little)
    return this
  }

  /**
   * A 32 bit float
   * @param value the number
   */
  public float32(value: number): this {
    const at = this.room(4)
    this.data.setFloat32(at, value, this.little)
    return this
  }

  /**
   * A 64 bit float
   * @param value the number
   */
  public float64(value: number): this {
    const at = this.room(8)
    this.data.setFloat64(at, value, this.little)
    return this
  }

  /**
   * An unsigned varint
   * @param value a count or id
   */
  public varUint(value: number): this {
    if (value >= 0 && value < 0x80 && (value | 0) === value) {
      const at = this.room(1)
      this.buffer[at] = value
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
   * A zigzag varint
   * @param value a whole number that may be negative
   */
  public varInt(value: number): this {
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
   * A length or count of some width
   * @param prefix bytes it takes
   * @param value the length
   */
  public size(prefix: PrefixSize, value: number): this {
    if (value > PacketWriter.largest[prefix]) {
      throw new EncoderError('Length is too large')
    }

    this.put(this.room(prefix) - this.origin, prefix, value)
    return this
  }

  /**
   * UTF-8 text after its byte length
   * @param value the text
   * @param prefix bytes in the length
   */
  public string(value: string, prefix: PrefixSize = 2): this {
    const length = value.length
    const at = this.room(prefix + length)
    const buffer = this.buffer
    const start = at + prefix
    let index = 0

    for (; index < length; index++) {
      const code = value.charCodeAt(index)
      if (code > 0x7f) break
      buffer[start + index] = code
    }

    this.position = at
    if (index === length) {
      this.size(prefix, length)
      this.position = start + length
      return this
    }

    const byteLength = Buffer.byteLength(value)
    const wideAt = this.room(prefix + byteLength)
    PacketWriter.utf8Write.call(this.buffer, value, wideAt + prefix, byteLength)
    this.position = wideAt
    this.size(prefix, byteLength)
    this.position = wideAt + prefix + byteLength
    return this
  }

  /**
   * Some bytes after their length
   * @param value what to copy in
   * @param prefix bytes in the length
   */
  public blob(value: Uint8Array, prefix: PrefixSize = 2): this {
    return this.size(prefix, value.length).bytes(value)
  }

  /**
   * Raw bytes, with nothing in front
   * @param value what to copy in
   */
  public bytes(value: Uint8Array): this {
    const size = value.length
    const at = this.room(size)
    if (size >= 24) this.buffer.set(value, at)
    else ByteBuf.copyBytes(value, 0, this.buffer, at, size)

    return this
  }

  /**
   * Lazy number view over the active buffer
   */
  private get data(): DataView {
    if (this.view !== null) return this.view

    const buffer = this.buffer
    const view = new DataView(
      buffer.buffer,
      buffer.byteOffset,
      buffer.byteLength,
    )
    this.view = view
    if (buffer === this.own) this.ownView = view

    return view
  }

  /**
   * Stores the low 16 bits of a number in the byte order
   * @param at where the first byte goes
   * @param value the number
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
   * Stores the low 32 bits of a number in the byte order
   * @param at where the first byte goes
   * @param value the number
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
   * Makes room for the next field and says where it starts
   * @param size bytes it takes
   */
  private room(size: number): number {
    const at = this.position
    const end = at + size
    if (end > this.end) this.grow(end)

    this.position = end
    return at
  }

  /**
   * Swaps in a bigger buffer, keeping what's written
   * @param size bytes needed in all
   */
  private grow(size: number): void {
    if (this.borrowed || size > this.limit) {
      throw new EncoderError('Packet is too large')
    }

    const own = new Uint8Array(
      Math.min(this.limit, Math.max(size, this.own.length * 2)),
    )
    own.set(this.own.subarray(0, this.position))
    this.own = own
    this.ownView = null
    this.buffer = own
    this.view = null
    this.end = own.length
  }
}
