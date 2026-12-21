import {
  ByteBuf,
  DecoderError,
  Runtime,
  type Endian,
  type RuntimeBytes,
} from '@netifyjs/netify'

import type { PrefixSize } from '../../../field/text/index.ts'
import { UuidField } from '../../../field/uuid/index.ts'

/**
 * Reads the fields of one packet straight off its bytes, never past its end
 * @class
 */
export class PacketReader {
  /**
   * Empty buffer held between reads so incoming buffers are not retained
   */
  private static readonly empty: ByteBuf = ByteBuf.allocate(0)

  /**
   * Cached runtime byte helpers
   */
  private static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Largest copy that's quicker to allocate and fill than to slice
   */
  private static readonly smallCopy: number = 192

  /**
   * Deepest nested packet allowed
   */
  private static readonly deepest: number = 256

  /**
   * Shared 8-byte scratch buffer for typed-array float and 64-bit reads
   */
  private static readonly scratchBytes: Uint8Array = new Uint8Array(8)

  /**
   * Uint32 view over the scratch buffer
   */
  private static readonly scratchU32: Uint32Array = new Uint32Array(
    PacketReader.scratchBytes.buffer,
  )

  /**
   * Float32 view over the scratch buffer
   */
  private static readonly scratchF32: Float32Array = new Float32Array(
    PacketReader.scratchBytes.buffer,
  )

  /**
   * Float64 view over the scratch buffer
   */
  private static readonly scratchF64: Float64Array = new Float64Array(
    PacketReader.scratchBytes.buffer,
  )

  /**
   * BigInt64 view over the scratch buffer
   */
  private static readonly scratchI64: BigInt64Array = new BigInt64Array(
    PacketReader.scratchBytes.buffer,
  )

  /**
   * BigUint64 view over the scratch buffer
   */
  private static readonly scratchU64: BigUint64Array = new BigUint64Array(
    PacketReader.scratchBytes.buffer,
  )

  /**
   * Whether the host CPU uses little-endian byte order
   */
  private static readonly hostLittle: boolean =
    new Uint16Array(new Uint8Array([1, 0]).buffer)[0] === 1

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
   * Current nested packet depth
   */
  private nesting: number

  /**
   * @param endian byte order of every number
   */
  public constructor(endian: Endian) {
    this.endian = endian
    this.little = endian === 'little'
    this.input = PacketReader.empty
    this.source = PacketReader.empty.array
    this.base = 0
    this.at = 0
    this.limit = 0
    this.nesting = 0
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
    this.nesting = 0
  }

  /**
   * Releases references to the active buffer after a decode
   */
  public reset(): void {
    this.input = PacketReader.empty
    this.source = PacketReader.empty.array
    this.base = 0
    this.at = 0
    this.limit = 0
    this.nesting = 0
  }

  /**
   * Enters one nested packet level, throwing past the depth limit
   */
  public enter(): void {
    if (this.nesting >= PacketReader.deepest) {
      throw new DecoderError('Packet is too deep')
    }

    this.nesting += 1
  }

  /**
   * Leaves one nested packet level
   */
  public leave(): void {
    this.nesting -= 1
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
    const at = this.take(8)
    if (!PacketReader.hostLittle) {
      return this.input.getInt64(at - this.base, this.endian)
    }

    this.loadWordPair(at)
    return PacketReader.scratchI64[0] ?? 0n
  }

  /**
   * An unsigned 64 bit number
   */
  public uint64(): bigint {
    const at = this.take(8)
    if (!PacketReader.hostLittle) {
      return this.input.getUint64(at - this.base, this.endian)
    }

    this.loadWordPair(at)
    return PacketReader.scratchU64[0] ?? 0n
  }

  /**
   * A 32 bit float
   */
  public float32(): number {
    const at = this.take(4)
    if (!PacketReader.hostLittle) {
      return this.input.getFloat32(at - this.base, this.endian)
    }

    const bytes = this.source
    const first = bytes[at] ?? 0
    const second = bytes[at + 1] ?? 0
    const third = bytes[at + 2] ?? 0
    const fourth = bytes[at + 3] ?? 0
    PacketReader.scratchU32[0] = this.little
      ? first | (second << 8) | (third << 16) | (fourth << 24)
      : (first << 24) | (second << 16) | (third << 8) | fourth
    return PacketReader.scratchF32[0] ?? 0
  }

  /**
   * A 64 bit float
   */
  public float64(): number {
    const at = this.take(8)
    if (!PacketReader.hostLittle) {
      return this.input.getFloat64(at - this.base, this.endian)
    }

    this.loadWordPair(at)
    return PacketReader.scratchF64[0] ?? 0
  }

  /**
   * An unsigned varint of up to 8 bytes
   */
  public varUint(): number {
    const bytes = this.source
    const limit = this.limit
    let at = this.at
    if (at >= limit) throw new DecoderError('Packet is too short')

    let value = bytes[at++] ?? 0
    if (value < 0x80) {
      this.at = at
      return value
    }

    value &= 0x7f
    if (at >= limit) throw new DecoderError('Packet is too short')

    let byte = bytes[at++] ?? 0
    if (byte === 0) throw new DecoderError('Varint is overlong')
    if (byte < 0x80) {
      this.at = at
      return value | (byte << 7)
    }

    value |= (byte & 0x7f) << 7
    if (at >= limit) throw new DecoderError('Packet is too short')

    byte = bytes[at++] ?? 0
    if (byte === 0) throw new DecoderError('Varint is overlong')
    if (byte < 0x80) {
      this.at = at
      return value | (byte << 14)
    }

    value |= (byte & 0x7f) << 14
    if (at >= limit) throw new DecoderError('Packet is too short')

    byte = bytes[at++] ?? 0
    if (byte === 0) throw new DecoderError('Varint is overlong')
    if (byte < 0x80) {
      this.at = at
      return value | (byte << 21)
    }

    value |= (byte & 0x7f) << 21
    let scale = 0x10000000
    for (let count = 4; count < 8; count++) {
      if (at >= limit) throw new DecoderError('Packet is too short')

      byte = bytes[at++] ?? 0
      if (byte === 0) throw new DecoderError('Varint is overlong')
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
    const bytes = this.source
    const limit = this.limit
    let at = this.at
    if (at >= limit) throw new DecoderError('Packet is too short')

    let value = bytes[at++] ?? 0
    if (value < 0x80) {
      this.at = at
      return (value >>> 1) ^ -(value & 1)
    }

    value &= 0x7f
    if (at >= limit) throw new DecoderError('Packet is too short')

    let byte = bytes[at++] ?? 0
    if (byte === 0) throw new DecoderError('Varint is overlong')
    if (byte < 0x80) {
      value |= byte << 7
      this.at = at
      return (value >>> 1) ^ -(value & 1)
    }

    value |= (byte & 0x7f) << 7
    if (at >= limit) throw new DecoderError('Packet is too short')

    byte = bytes[at++] ?? 0
    if (byte === 0) throw new DecoderError('Varint is overlong')
    if (byte < 0x80) {
      value |= byte << 14
      this.at = at
      return (value >>> 1) ^ -(value & 1)
    }

    value |= (byte & 0x7f) << 14
    if (at >= limit) throw new DecoderError('Packet is too short')

    byte = bytes[at++] ?? 0
    if (byte === 0) throw new DecoderError('Varint is overlong')
    if (byte < 0x80) {
      value |= byte << 21
      this.at = at
      return (value >>> 1) ^ -(value & 1)
    }

    value |= (byte & 0x7f) << 21
    let scale = 0x10000000
    for (let count = 4; count < 8; count++) {
      if (at >= limit) throw new DecoderError('Packet is too short')

      byte = bytes[at++] ?? 0
      if (byte === 0) throw new DecoderError('Varint is overlong')

      if (count === 7) {
        if (byte >= 0x80) throw new DecoderError('Varint is too long')
        if (byte > 0x1f) throw new DecoderError('Varint is too large')

        if (byte > 0x0f) {
          const zigzag = BigInt(value) + (BigInt(byte) << 49n)
          const decoded = Number(
            (zigzag & 1n) === 0n ? zigzag >> 1n : -((zigzag + 1n) >> 1n),
          )
          if (
            decoded < Number.MIN_SAFE_INTEGER ||
            decoded > Number.MAX_SAFE_INTEGER
          ) {
            throw new DecoderError('Varint is too large')
          }

          this.at = at
          return decoded
        }
      }

      value += (byte & 0x7f) * scale
      if (byte < 0x80) {
        this.at = at
        return value % 2 === 0 ? value / 2 : -(value + 1) / 2
      }

      scale *= 0x80
    }

    throw new DecoderError('Varint is too long')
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
    if (size === 0) return ''

    const at = this.take(size)
    const finish = at + size
    const bytes = this.source
    if (size <= 24) {
      let text = ''
      let cursor = at
      while (cursor + 4 <= finish) {
        const first = bytes[cursor] ?? 0
        const second = bytes[cursor + 1] ?? 0
        const third = bytes[cursor + 2] ?? 0
        const fourth = bytes[cursor + 3] ?? 0
        if (((first | second | third | fourth) & 0x80) !== 0) {
          return PacketReader.runtimeBytes.utf8Slice(bytes, at, finish)
        }

        text += String.fromCharCode(first, second, third, fourth)
        cursor += 4
      }

      while (cursor < finish) {
        const byte = bytes[cursor++] ?? 0
        if (byte >= 0x80) {
          return PacketReader.runtimeBytes.utf8Slice(bytes, at, finish)
        }

        text += String.fromCharCode(byte)
      }

      return text
    }

    return PacketReader.runtimeBytes.utf8Slice(bytes, at, finish)
  }

  /**
   * A UUID
   */
  public uuid(): string {
    return UuidField.readBytes(this.source, this.take(UuidField.byteLength))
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
   * Packs 8 wire bytes into the little-endian scratch word pair
   * @param at starting byte offset
   */
  private loadWordPair(at: number): void {
    const bytes = this.source
    const b0 = bytes[at] ?? 0
    const b1 = bytes[at + 1] ?? 0
    const b2 = bytes[at + 2] ?? 0
    const b3 = bytes[at + 3] ?? 0
    const b4 = bytes[at + 4] ?? 0
    const b5 = bytes[at + 5] ?? 0
    const b6 = bytes[at + 6] ?? 0
    const b7 = bytes[at + 7] ?? 0
    if (this.little) {
      PacketReader.scratchU32[0] = b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)
      PacketReader.scratchU32[1] = b4 | (b5 << 8) | (b6 << 16) | (b7 << 24)
      return
    }

    PacketReader.scratchU32[1] = (b0 << 24) | (b1 << 16) | (b2 << 8) | b3
    PacketReader.scratchU32[0] = (b4 << 24) | (b5 << 16) | (b6 << 8) | b7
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
