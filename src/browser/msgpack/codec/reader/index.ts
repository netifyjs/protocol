import { DecoderError } from '@netifyjs/netify/errors'
import { ByteCopy } from '../../../../format/bytes/copy/index.ts'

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
      /**
       * Keeps a leading byte order mark
       */
      ignoreBOM: true,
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
   * Narrows a 64-bit bigint to a safe integer number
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
      (((bytes[at] ?? 0) << 24) |
        ((bytes[at + 1] ?? 0) << 16) |
        ((bytes[at + 2] ?? 0) << 8) |
        (bytes[at + 3] ?? 0)) >>>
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
    if (size === 0) return ''

    const at = this.at
    const end = at + size
    if (end > this.limit) throw new DecoderError('Packet is invalid')

    this.at = end
    if (size <= 48) {
      const bytes = this.bytes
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
    return ByteCopy.of(this.bytes, at, end)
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
