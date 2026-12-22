import {
  ByteBuf,
  EncoderError,
  Runtime,
  type Endian,
  type RuntimeBytes,
} from '@netifyjs/netify'

import type { PrefixSize } from '../../../../field/text/prefix/index.ts'
import { PacketBuffer } from '../buffer/index.ts'
import { IntegerWriter } from '../integers/index.ts'
import { VarintWriter } from '../varint/index.ts'

/**
 * Writes the fields of one packet into its own reused buffer or into room made for it
 * @class
 */
export class PacketWriter extends PacketBuffer {
  /**
   * Cached runtime byte helpers
   */
  private static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * @param limit most bytes one packet can take
   * @param endian byte order of every number
   */
  public constructor(limit: number, endian: Endian) {
    super(limit, endian)
  }

  /**
   * Fills in bytes that were kept free
   * @param at where the number goes
   * @param size how many bytes it takes
   * @param value what to write
   */
  public put(at: number, size: 1 | 2 | 4, value: number): void {
    IntegerWriter.put(this.buffer, this.origin + at, size, value, this.little)
  }

  /**
   * A signed byte
   * @param value small signed number
   */
  public int8(value: number): this {
    const at = this.room(1)
    this.buffer[at] = value
    return this
  }

  /**
   * An unsigned byte
   * @param value unsigned byte
   */
  public uint8(value: number): this {
    const at = this.room(1)
    this.buffer[at] = value
    return this
  }

  /**
   * A byte that's 1 for true
   * @param value boolean flag
   */
  public boolean(value: boolean): this {
    return this.uint8(value ? 1 : 0)
  }

  /**
   * A signed 16 bit number
   * @param value integer to write
   */
  public int16(value: number): this {
    const at = this.room(2)
    IntegerWriter.put16(this.buffer, at, value, this.little)
    return this
  }

  /**
   * An unsigned 16 bit number
   * @param value integer to write
   */
  public uint16(value: number): this {
    const at = this.room(2)
    IntegerWriter.put16(this.buffer, at, value, this.little)
    return this
  }

  /**
   * A signed 32 bit number
   * @param value integer to write
   */
  public int32(value: number): this {
    const at = this.room(4)
    IntegerWriter.put32(this.buffer, at, value, this.little)
    return this
  }

  /**
   * An unsigned 32 bit number
   * @param value integer to write
   */
  public uint32(value: number): this {
    const at = this.room(4)
    IntegerWriter.put32(this.buffer, at, value, this.little)
    return this
  }

  /**
   * A signed 64 bit number
   * @param value integer to write
   */
  public int64(value: bigint): this {
    const at = this.room(8)
    this.data.setBigInt64(at, value, this.little)
    return this
  }

  /**
   * An unsigned 64 bit number
   * @param value integer to write
   */
  public uint64(value: bigint): this {
    const at = this.room(8)
    this.data.setBigUint64(at, value, this.little)
    return this
  }

  /**
   * A 32 bit float
   * @param value floating point number
   */
  public float32(value: number): this {
    const at = this.room(4)
    this.data.setFloat32(at, value, this.little)
    return this
  }

  /**
   * A 64 bit float
   * @param value floating point number
   */
  public float64(value: number): this {
    const at = this.room(8)
    this.data.setFloat64(at, value, this.little)
    return this
  }

  /**
   * An unsigned varint
   * @param value count or identifier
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

    const at = this.room(VarintWriter.uintSize(value))
    VarintWriter.putUint(this.buffer, at, value)
    return this
  }

  /**
   * A zigzag varint
   * @param value whole number that may be negative
   */
  public varInt(value: number): this {
    if (!Number.isSafeInteger(value)) {
      throw new EncoderError('Varint is out of range')
    }

    if (value >= -4_503_599_627_370_496 && value <= 4_503_599_627_370_495) {
      return this.varUint(value < 0 ? -value * 2 - 1 : value * 2)
    }

    const at = this.room(VarintWriter.bigZigzagBytes)
    VarintWriter.putBigZigzag(this.buffer, at, value)
    return this
  }

  /**
   * A length or count of some width
   * @param prefix bytes it takes
   * @param value length to write
   */
  public size(prefix: PrefixSize, value: number): this {
    if (value > IntegerWriter.largest[prefix]) {
      throw new EncoderError('Length is too large')
    }

    this.put(this.room(prefix) - this.origin, prefix, value)
    return this
  }

  /**
   * UTF-8 text after its byte length
   * @param value text to write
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
    PacketWriter.runtimeBytes.utf8Write(
      this.buffer,
      value,
      wideAt + prefix,
      byteLength,
    )
    this.position = wideAt
    this.size(prefix, byteLength)
    this.position = wideAt + prefix + byteLength
    return this
  }

  /**
   * Some bytes after their length
   * @param value bytes to copy in
   * @param prefix bytes in the length
   */
  public blob(value: Uint8Array, prefix: PrefixSize = 2): this {
    return this.size(prefix, value.length).bytes(value)
  }

  /**
   * Raw bytes with nothing in front
   * @param value bytes to copy in
   */
  public bytes(value: Uint8Array): this {
    const size = value.length
    const at = this.room(size)
    if (size >= 24) this.buffer.set(value, at)
    else ByteBuf.copyBytes(value, 0, this.buffer, at, size)

    return this
  }
}
