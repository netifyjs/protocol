import { ByteBuf, DecoderError, type Endian } from '@netifyjs/netify'

import type { PrefixSize } from '../../field/text/index.ts'

/**
 * Reads the fields of one packet straight off its bytes, never past its end
 * @class
 */
export class PacketReader {
  /**
   * Largest copy that's quicker to allocate and fill than to slice
   */
  private static readonly smallCopy: number = 192

  /**
   * Byte order of every number
   */
  private readonly endian: Endian

  /**
   * Whether numbers are little endian
   */
  private readonly little: boolean

  /**
   * Buffer the packet sits in
   */
  private input: ByteBuf

  /**
   * Bytes under that buffer
   */
  private source: Uint8Array

  /**
   * Where the buffer starts in those bytes
   */
  private base: number

  /**
   * Next byte to read, in those bytes
   */
  private at: number

  /**
   * Just past the packet's last byte, in those bytes
   */
  private limit: number

  /**
   * @param endian byte order of every number
   */
  public constructor(endian: Endian) {
    this.endian = endian
    this.little = endian === 'little'
    this.input = ByteBuf.allocate(0)
    this.source = this.input.array
    this.base = 0
    this.at = 0
    this.limit = 0
  }

  /**
   * Bytes left in the packet
   */
  public get remaining(): number {
    return this.limit - this.at
  }

  /**
   * Where reading got to, counted like the buffer's reader index
   */
  public get position(): number {
    return this.at - this.base
  }

  /**
   * Points at a packet from the buffer's reader index to its end
   * @param input the bytes it sits in
   * @param end index just past its last byte
   */
  public begin(input: ByteBuf, end: number): void {
    const base = input.arrayOffset

    this.input = input
    this.source = input.array
    this.base = base
    this.at = base + input.readerIndex
    this.limit = base + end
  }

  /**
   * Stops reading at an earlier end
   * @param end index just past the packet's last byte
   */
  public narrow(end: number): void {
    const limit = this.base + end
    if (limit > this.limit || limit < this.at) {
      throw new DecoderError('Packet is too short')
    }

    this.limit = limit
  }

  /**
   * A signed byte
   */
  public int8(): number {
    return (this.uint8() << 24) >> 24
  }

  /**
   * An unsigned byte
   */
  public uint8(): number {
    const at = this.take(1)
    return this.source[at] ?? 0
  }

  /**
   * A byte read as true unless it's zero
   */
  public boolean(): boolean {
    return this.uint8() !== 0
  }

  /**
   * A signed 16 bit number
   */
  public int16(): number {
    return (this.uint16() << 16) >> 16
  }

  /**
   * An unsigned 16 bit number
   */
  public uint16(): number {
    const at = this.take(2)
    const bytes = this.source
    const first = bytes[at] ?? 0
    const second = bytes[at + 1] ?? 0

    return this.little ? first | (second << 8) : (first << 8) | second
  }

  /**
   * A signed 32 bit number
   */
  public int32(): number {
    return this.uint32() | 0
  }

  /**
   * An unsigned 32 bit number
   */
  public uint32(): number {
    const at = this.take(4)
    const bytes = this.source
    const first = bytes[at] ?? 0
    const second = bytes[at + 1] ?? 0
    const third = bytes[at + 2] ?? 0
    const fourth = bytes[at + 3] ?? 0

    return this.little
      ? (first | (second << 8) | (third << 16) | (fourth << 24)) >>> 0
      : ((first << 24) | (second << 16) | (third << 8) | fourth) >>> 0
  }

  /**
   * A signed 64 bit number
   */
  public int64(): bigint {
    return this.input.getInt64(this.take(8) - this.base, this.endian)
  }

  /**
   * An unsigned 64 bit number
   */
  public uint64(): bigint {
    return this.input.getUint64(this.take(8) - this.base, this.endian)
  }

  /**
   * A 32 bit float
   */
  public float32(): number {
    return this.input.getFloat32(this.take(4) - this.base, this.endian)
  }

  /**
   * A 64 bit float
   */
  public float64(): number {
    return this.input.getFloat64(this.take(8) - this.base, this.endian)
  }

  /**
   * An unsigned varint of up to 8 bytes
   */
  public varUint(): number {
    const bytes = this.source
    const limit = this.limit
    let at = this.at
    let value = 0
    let scale = 1

    for (let count = 0; count < 8; count++) {
      if (at >= limit) throw new DecoderError('Packet is too short')

      const byte = bytes[at++] ?? 0
      if (count === 7 && byte > 0x0f && byte < 0x80) {
        throw new DecoderError('Varint is too large')
      }

      value += (byte & 0x7f) * scale
      if (byte < 0x80) {
        this.at = at
        return value
      }

      scale *= 0x80
    }

    throw new DecoderError('Varint is too long')
  }

  /**
   * A zigzag signed varint
   */
  public varInt(): number {
    const zigzag = this.varUint()

    return zigzag % 2 === 0 ? zigzag / 2 : -(zigzag + 1) / 2
  }

  /**
   * A length written before a string, list or blob
   * @param prefix bytes the length takes
   */
  public size(prefix: PrefixSize): number {
    if (prefix === 1) return this.uint8()
    if (prefix === 2) return this.uint16()
    return this.uint32()
  }

  /**
   * UTF-8 text after its length
   * @param prefix bytes the length takes
   */
  public string(prefix: PrefixSize = 2): string {
    const size = this.size(prefix)
    const input = this.input

    input.readerIndex = this.take(size) - this.base
    return input.readString(size)
  }

  /**
   * Bytes after their length
   * @param prefix bytes the length takes
   */
  public blob(prefix: PrefixSize = 2): Uint8Array {
    return this.bytes(this.size(prefix))
  }

  /**
   * A copy of the next few bytes
   * @param size how many
   */
  public bytes(size: number): Uint8Array {
    const at = this.take(size)
    if (size > PacketReader.smallCopy) return this.source.slice(at, at + size)

    const copy = new Uint8Array(size)

    ByteBuf.copyBytes(this.source, at, copy, 0, size)
    return copy
  }

  /**
   * A copy of everything left in the packet
   */
  public rest(): Uint8Array {
    return this.bytes(this.remaining)
  }

  /**
   * Moves past some bytes and says where they start
   * @param size how many
   */
  private take(size: number): number {
    const at = this.at
    if (size < 0 || at + size > this.limit) {
      throw new DecoderError('Packet is too short')
    }

    this.at = at + size
    return at
  }
}
