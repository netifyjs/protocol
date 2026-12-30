import { DecoderError } from '@netifyjs/netify/errors'

import type { PrefixSize } from '../../../../field/text/index.ts'
import { UuidField } from '../../../../field/uuid/index.ts'
import type { BrowserEndian } from '../../../terms/endian/index.ts'
import { ByteCopy } from '../../../../format/bytes/copy/index.ts'

/**
 * Reads binary packet fields off a byte array using standard Web APIs
 * @class
 */
export class BrowserBinaryReader {
  /**
   * Empty byte array used before begin
   */
  private static readonly empty: Uint8Array = /* @__PURE__ */ new Uint8Array(0)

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
   * Shared 8-byte scratch array for float and 64-bit reads
   */
  private static readonly scratchBytes: Uint8Array =
    /* @__PURE__ */ new Uint8Array(8)

  /**
   * DataView over the shared scratch array
   */
  private static readonly scratchView: DataView = /* @__PURE__ */ new DataView(
    BrowserBinaryReader.scratchBytes.buffer,
  )

  /**
   * Deepest nested packet allowed
   */
  private static readonly deepest: number = 256

  /**
   * Whether multi-byte numbers are little endian
   */
  private readonly little: boolean

  /**
   * Active byte array being read
   */
  private source: Uint8Array

  /**
   * Start offset of the current frame in source
   */
  private base: number

  /**
   * Next byte offset to read in source
   */
  private at: number

  /**
   * Exclusive end offset of the current frame in source
   */
  private limit: number

  /**
   * Current nested packet depth
   */
  private nesting: number

  /**
   * @param endian byte order of every number
   */
  public constructor(endian: BrowserEndian) {
    this.little = endian === 'little'
    this.source = BrowserBinaryReader.empty
    this.base = 0
    this.at = 0
    this.limit = 0
    this.nesting = 0
  }

  /**
   * Bytes left in the current frame
   */
  public get remaining(): number {
    return this.limit - this.at
  }

  /**
   * Current read position relative to the start offset
   */
  public get position(): number {
    return this.at - this.base
  }

  /**
   * Points at a byte slice for one packet decode
   * @param source backing byte array
   * @param start first byte offset
   * @param end exclusive end offset
   */
  public begin(source: Uint8Array, start: number, end: number): void {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      end > source.length
    ) {
      throw new DecoderError('Packet is invalid')
    }

    this.source = source
    this.base = start
    this.at = start
    this.limit = end
    this.nesting = 0
  }

  /**
   * Releases reference to the active byte array
   */
  public reset(): void {
    this.source = BrowserBinaryReader.empty
    this.base = 0
    this.at = 0
    this.limit = 0
    this.nesting = 0
  }

  /**
   * Enters one nested packet level
   */
  public enter(): void {
    if (this.nesting >= BrowserBinaryReader.deepest) {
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
   * Stops reading at an earlier offset
   * @param end relative end offset
   */
  public narrow(end: number): void {
    const limit = this.base + end
    if (!Number.isInteger(end) || limit > this.limit || limit < this.at) {
      throw new DecoderError('Packet is too short')
    }

    this.limit = limit
  }

  /**
   * A signed 8-bit integer
   */
  public int8(): number {
    return (this.uint8() << 24) >> 24
  }

  /**
   * An unsigned 8-bit integer
   */
  public uint8(): number {
    const at = this.take(1)
    return this.source[at] ?? 0
  }

  /**
   * A boolean byte
   */
  public boolean(): boolean {
    return this.uint8() !== 0
  }

  /**
   * A signed 16-bit integer
   */
  public int16(): number {
    return (this.uint16() << 16) >> 16
  }

  /**
   * An unsigned 16-bit integer
   */
  public uint16(): number {
    const at = this.take(2)
    const bytes = this.source
    const first = bytes[at] ?? 0
    const second = bytes[at + 1] ?? 0

    return this.little ? first | (second << 8) : (first << 8) | second
  }

  /**
   * A signed 32-bit integer
   */
  public int32(): number {
    return this.uint32() | 0
  }

  /**
   * An unsigned 32-bit integer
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
   * A signed 64-bit integer
   */
  public int64(): bigint {
    return this.load(8).getBigInt64(0, this.little)
  }

  /**
   * An unsigned 64-bit integer
   */
  public uint64(): bigint {
    return this.load(8).getBigUint64(0, this.little)
  }

  /**
   * A 32-bit float
   */
  public float32(): number {
    return this.load(4).getFloat32(0, this.little)
  }

  /**
   * A 64-bit float
   */
  public float64(): number {
    return this.load(8).getFloat64(0, this.little)
  }

  /**
   * An unsigned varint of up to 8 bytes
   */
  public varUint(): number {
    const bytes = this.source
    const limit = this.limit
    let at = this.at
    if (at >= limit) throw new DecoderError('Packet is too short')

    const byte0 = bytes[at] ?? 0
    if (byte0 < 0x80) {
      this.at = at + 1
      return byte0
    }

    if (at + 1 >= limit) throw new DecoderError('Packet is too short')
    const byte1 = bytes[at + 1] ?? 0
    if (byte1 === 0) throw new DecoderError('Varint is overlong')
    if (byte1 < 0x80) {
      this.at = at + 2
      return (byte0 & 0x7f) | (byte1 << 7)
    }

    if (at + 2 >= limit) throw new DecoderError('Packet is too short')
    const byte2 = bytes[at + 2] ?? 0
    if (byte2 === 0) throw new DecoderError('Varint is overlong')
    if (byte2 < 0x80) {
      this.at = at + 3
      return (byte0 & 0x7f) | ((byte1 & 0x7f) << 7) | (byte2 << 14)
    }

    if (at + 3 >= limit) throw new DecoderError('Packet is too short')
    const byte3 = bytes[at + 3] ?? 0
    if (byte3 === 0) throw new DecoderError('Varint is overlong')
    if (byte3 < 0x80) {
      this.at = at + 4
      return (
        (byte0 & 0x7f) |
        ((byte1 & 0x7f) << 7) |
        ((byte2 & 0x7f) << 14) |
        (byte3 << 21)
      )
    }

    let value =
      (byte0 & 0x7f) |
      ((byte1 & 0x7f) << 7) |
      ((byte2 & 0x7f) << 14) |
      ((byte3 & 0x7f) << 21)
    at += 4
    let scale = 0x10000000

    for (let count = 4; count < 8; count++) {
      if (at >= limit) throw new DecoderError('Packet is too short')

      const byte = bytes[at++] ?? 0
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

    const byte0 = bytes[at] ?? 0
    if (byte0 < 0x80) {
      this.at = at + 1
      return (byte0 >>> 1) ^ -(byte0 & 1)
    }

    if (at + 1 >= limit) throw new DecoderError('Packet is too short')
    const byte1 = bytes[at + 1] ?? 0
    if (byte1 === 0) throw new DecoderError('Varint is overlong')
    if (byte1 < 0x80) {
      this.at = at + 2
      const raw = (byte0 & 0x7f) | (byte1 << 7)
      return (raw >>> 1) ^ -(raw & 1)
    }

    if (at + 2 >= limit) throw new DecoderError('Packet is too short')
    const byte2 = bytes[at + 2] ?? 0
    if (byte2 === 0) throw new DecoderError('Varint is overlong')
    if (byte2 < 0x80) {
      this.at = at + 3
      const raw = (byte0 & 0x7f) | ((byte1 & 0x7f) << 7) | (byte2 << 14)
      return (raw >>> 1) ^ -(raw & 1)
    }

    if (at + 3 >= limit) throw new DecoderError('Packet is too short')
    const byte3 = bytes[at + 3] ?? 0
    if (byte3 === 0) throw new DecoderError('Varint is overlong')
    if (byte3 < 0x80) {
      this.at = at + 4
      const raw =
        (byte0 & 0x7f) |
        ((byte1 & 0x7f) << 7) |
        ((byte2 & 0x7f) << 14) |
        (byte3 << 21)
      return (raw >>> 1) ^ -(raw & 1)
    }

    let value =
      (byte0 & 0x7f) |
      ((byte1 & 0x7f) << 7) |
      ((byte2 & 0x7f) << 14) |
      ((byte3 & 0x7f) << 21)
    at += 4
    let scale = 0x10000000

    for (let count = 4; count < 8; count++) {
      if (at >= limit) throw new DecoderError('Packet is too short')

      const byte = bytes[at++] ?? 0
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
   * A length prefix of 1, 2 or 4 bytes
   * @param prefix bytes in the prefix
   */
  public size(prefix: PrefixSize): number {
    if (prefix === 1) return this.uint8()
    if (prefix === 2) return this.uint16()
    return this.uint32()
  }

  /**
   * Length-prefixed UTF-8 text
   * @param prefix bytes in the length prefix
   */
  public string(prefix: PrefixSize = 2): string {
    const size = this.size(prefix)
    if (size === 0) return ''

    const at = this.take(size)
    const end = at + size
    if (size <= 48) {
      const bytes = this.source
      let text = ''
      let index = at
      let ascii = true

      while (index + 8 <= end) {
        const byte0 = bytes[index] ?? 0
        const byte1 = bytes[index + 1] ?? 0
        const byte2 = bytes[index + 2] ?? 0
        const byte3 = bytes[index + 3] ?? 0
        const byte4 = bytes[index + 4] ?? 0
        const byte5 = bytes[index + 5] ?? 0
        const byte6 = bytes[index + 6] ?? 0
        const byte7 = bytes[index + 7] ?? 0
        if (
          ((byte0 | byte1 | byte2 | byte3 | byte4 | byte5 | byte6 | byte7) &
            0x80) !==
          0
        ) {
          ascii = false
          break
        }

        text += String.fromCharCode(
          byte0,
          byte1,
          byte2,
          byte3,
          byte4,
          byte5,
          byte6,
          byte7,
        )
        index += 8
      }

      if (ascii && index + 4 <= end) {
        const byte0 = bytes[index] ?? 0
        const byte1 = bytes[index + 1] ?? 0
        const byte2 = bytes[index + 2] ?? 0
        const byte3 = bytes[index + 3] ?? 0
        if (((byte0 | byte1 | byte2 | byte3) & 0x80) !== 0) {
          ascii = false
        } else {
          text += String.fromCharCode(byte0, byte1, byte2, byte3)
          index += 4
        }
      }

      if (ascii) {
        for (; index < end; index++) {
          const byte = bytes[index] ?? 0
          if (byte >= 0x80) {
            ascii = false
            break
          }

          text += String.fromCharCode(byte)
        }
      }

      if (ascii) return text
    }

    try {
      return BrowserBinaryReader.textDecoder.decode(
        this.source.subarray(at, end),
      )
    } catch (cause) {
      throw new DecoderError('Text is invalid', { cause })
    }
  }

  /**
   * Canonical lowercase hyphenated UUID string
   */
  public uuid(): string {
    return UuidField.readBytes(this.source, this.take(UuidField.byteLength))
  }

  /**
   * Length-prefixed raw bytes
   * @param prefix bytes in the length prefix
   */
  public blob(prefix: PrefixSize = 2): Uint8Array {
    return this.bytes(this.size(prefix))
  }

  /**
   * A copy of the next byte range
   * @param size number of bytes to read
   */
  public bytes(size: number): Uint8Array {
    const at = this.take(size)
    return ByteCopy.of(this.source, at, at + size)
  }

  /**
   * A copy of every remaining byte in the frame
   */
  public rest(): Uint8Array {
    return this.bytes(this.remaining)
  }

  /**
   * Copies 4 or 8 bytes into scratch memory and returns its DataView
   * @param width width in bytes
   */
  private load(width: 4 | 8): DataView {
    const at = this.take(width)
    const bytes = this.source
    const scratch = BrowserBinaryReader.scratchBytes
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

    return BrowserBinaryReader.scratchView
  }

  /**
   * Advances the cursor by a byte count and returns the start offset
   * @param size number of bytes to consume
   */
  private take(size: number): number {
    const at = this.at
    if (!Number.isInteger(size) || !(size >= 0) || at + size > this.limit) {
      throw new DecoderError('Packet is too short')
    }

    this.at = at + size
    return at
  }
}
