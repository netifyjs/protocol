import { ByteBuf, DecoderError, type Endian } from '@netifyjs/netify'

import type { PrefixSize } from '../../field/text/index.ts'

/**
 * Reads the fields of one packet, never past its end
 * @class
 */
export class PacketReader {
  /**
   * Byte order of every number
   */
  private readonly endian: Endian

  /**
   * Bytes the packet sits in
   */
  private input: ByteBuf

  /**
   * Index just past the packet's last byte
   */
  private end: number

  /**
   * @param endian byte order of every number
   */
  public constructor(endian: Endian) {
    this.endian = endian
    this.input = ByteBuf.allocate(0)
    this.end = 0
  }

  /**
   * Bytes of the packet still unread
   */
  public get remaining(): number {
    return this.end - this.input.readerIndex
  }

  /**
   * Points it at the next packet
   * @param input bytes positioned at the packet's content
   * @param end index just past its last byte
   */
  public begin(input: ByteBuf, end: number): void {
    this.input = input
    this.end = end
  }

  /**
   * A signed byte
   */
  public int8(): number {
    this.need(1)
    return this.input.readInt8()
  }

  /**
   * An unsigned byte
   */
  public uint8(): number {
    this.need(1)
    return this.input.readUint8()
  }

  /**
   * A byte that's zero for false
   */
  public boolean(): boolean {
    return this.uint8() !== 0
  }

  /**
   * A signed 16 bit number
   */
  public int16(): number {
    this.need(2)
    return this.input.readInt16(this.endian)
  }

  /**
   * An unsigned 16 bit number
   */
  public uint16(): number {
    this.need(2)
    return this.input.readUint16(this.endian)
  }

  /**
   * A signed 32 bit number
   */
  public int32(): number {
    this.need(4)
    return this.input.readInt32(this.endian)
  }

  /**
   * An unsigned 32 bit number
   */
  public uint32(): number {
    this.need(4)
    return this.input.readUint32(this.endian)
  }

  /**
   * A signed 64 bit number
   */
  public int64(): bigint {
    this.need(8)
    return this.input.readInt64(this.endian)
  }

  /**
   * An unsigned 64 bit number
   */
  public uint64(): bigint {
    this.need(8)
    return this.input.readUint64(this.endian)
  }

  /**
   * A 32 bit float
   */
  public float32(): number {
    this.need(4)
    return this.input.readFloat32(this.endian)
  }

  /**
   * A 64 bit float
   */
  public float64(): number {
    this.need(8)
    return this.input.readFloat64(this.endian)
  }

  /**
   * An unsigned varint
   */
  public varUint(): number {
    const value = this.input.readVarUint()
    if (this.input.readerIndex > this.end) {
      throw new DecoderError('Packet is too short')
    }

    return value
  }

  /**
   * A zigzag varint
   */
  public varInt(): number {
    const value = this.input.readVarInt()
    if (this.input.readerIndex > this.end) {
      throw new DecoderError('Packet is too short')
    }

    return value
  }

  /**
   * A length or count of some width
   * @param prefix bytes it takes
   */
  public size(prefix: PrefixSize): number {
    if (prefix === 1) return this.uint8()
    if (prefix === 2) return this.uint16()
    return this.uint32()
  }

  /**
   * UTF-8 text after its byte length
   * @param prefix bytes in the length
   */
  public string(prefix: PrefixSize = 2): string {
    const size = this.size(prefix)

    this.need(size)
    return this.input.readString(size)
  }

  /**
   * A copy of some bytes after their length
   * @param prefix bytes in the length
   */
  public blob(prefix: PrefixSize = 2): Uint8Array {
    return this.bytes(this.size(prefix))
  }

  /**
   * A copy of the next bytes
   * @param size how many
   */
  public bytes(size: number): Uint8Array {
    this.need(size)
    return this.input.readBytes(size)
  }

  /**
   * A copy of everything left in the packet
   */
  public rest(): Uint8Array {
    return this.bytes(this.remaining)
  }

  /**
   * Refuses to read past the packet
   * @param size bytes about to be read
   */
  private need(size: number): void {
    if (size < 0 || this.input.readerIndex + size > this.end) {
      throw new DecoderError('Packet is too short')
    }
  }
}
