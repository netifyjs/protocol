import { ByteBuf, Runtime, type RuntimeBytes } from '@netifyjs/netify'

import { DoubleWords } from '../../../double/index.ts'
import type {
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../../../field/discriminated/index.ts'
import { MessagePackWriter } from '../../writer/index.ts'
import { ByteCopy } from '../../../bytes/copy/index.ts'

/**
 * Shared byte buffers and low-level MessagePack wire helpers
 * @class
 */
export class ShapeBytes {
  /**
   * Cached runtime byte helpers
   */
  public static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Shared 8-byte scratch array for float and 64-bit conversions
   */
  public static readonly scratchBytes: Uint8Array = new Uint8Array(8)

  /**
   * DataView over the shared 8-byte scratch array
   */
  public static readonly scratchView: DataView = new DataView(
    ShapeBytes.scratchBytes.buffer,
  )

  /**
   * 32-bit unsigned word view over the shared 8-byte scratch array
   */
  public static readonly scratchU32: Uint32Array = new Uint32Array(
    ShapeBytes.scratchBytes.buffer,
  )

  /**
   * 32-bit float view over the shared 8-byte scratch array
   */
  public static readonly scratchF32: Float32Array = new Float32Array(
    ShapeBytes.scratchBytes.buffer,
  )

  /**
   * 64-bit float view over the shared 8-byte scratch array
   */
  public static readonly scratchF64: Float64Array = new Float64Array(
    ShapeBytes.scratchBytes.buffer,
  )

  /**
   * Signed 64-bit integer view over the shared 8-byte scratch array
   */
  public static readonly scratchI64: BigInt64Array = new BigInt64Array(
    ShapeBytes.scratchBytes.buffer,
  )

  /**
   * Unsigned 64-bit integer view over the shared 8-byte scratch array
   */
  public static readonly scratchU64: BigUint64Array = new BigUint64Array(
    ShapeBytes.scratchBytes.buffer,
  )

  /**
   * Whether the host CPU is little endian
   */
  public static readonly hostLittle: boolean =
    new Uint8Array(Uint16Array.of(1).buffer)[0] === 1

  /**
   * Deepest nested packet allowed
   */
  public static readonly deepest: number = 256

  /**
   * Encodes short static key strings once at registration
   */
  private static readonly textEncoder: TextEncoder = new TextEncoder()

  /**
   * Largest small copy made with new Uint8Array and copyBytes
   */
  private static readonly smallCopy: number = 192

  /**
   * Encodes a short string as a MessagePack fixstr, or null
   * @param text any key or packet name
   */
  public static encodeKey(text: string): Uint8Array | null {
    const raw = ShapeBytes.textEncoder.encode(text)
    if (raw.length > 31) return null

    const bytes = new Uint8Array(1 + raw.length)
    bytes[0] = 0xa0 | raw.length
    bytes.set(raw, 1)
    return bytes
  }

  /**
   * Encodes a field name of any length
   * @param text the name
   */
  public static encodeName(text: string): Uint8Array {
    return new MessagePackWriter().write(text).slice()
  }

  /**
   * A tag's key, or null if its variants can't be read by shape
   * @param field the discriminated field
   */
  public static tagBytes(
    field: DiscriminatedField<DiscriminatedVariants>,
  ): Uint8Array | null {
    const fits = field.entries.every(
      (entry): boolean =>
        ShapeBytes.encodeKey(entry.name) !== null &&
        entry.type.schema.entries.length < 0xffff,
    )

    return fits ? ShapeBytes.encodeKey(field.tag) : null
  }

  /**
   * Reads up to nine digits as a whole number, or -1
   * @param bytes what came in
   * @param at index to read from
   * @param length how many bytes it fills
   */
  public static readWhole(
    bytes: Uint8Array,
    at: number,
    length: number,
  ): number {
    let value = (bytes[at] ?? 0) - 48
    if (length === 0 || length > 9 || value < 0 || value > 9) return -1
    if (value === 0 && length > 1) return -1

    for (let index = at + 1; index < at + length; index++) {
      const digit = (bytes[index] ?? 0) - 48
      if (digit < 0 || digit > 9) return -1

      value = value * 10 + digit
    }

    return value
  }

  /**
   * Writes a validated safe integer as a MessagePack fixstr of ASCII digits
   * @param target where the bytes go
   * @param at index to write at
   * @param value integer key
   */
  public static writeIntKey(
    target: Uint8Array,
    at: number,
    value: number,
  ): number {
    if (value >= 0) {
      if (value < 10) {
        target[at] = 0xa1
        target[at + 1] = 48 + value
        return at + 2
      }

      if (value < 100) {
        const tens = (value / 10) | 0
        target[at] = 0xa2
        target[at + 1] = 48 + tens
        target[at + 2] = 48 + (value - tens * 10)
        return at + 3
      }

      if (value < 1000) {
        const hundreds = (value / 100) | 0
        const rest = value - hundreds * 100
        const tens = (rest / 10) | 0
        target[at] = 0xa3
        target[at + 1] = 48 + hundreds
        target[at + 2] = 48 + tens
        target[at + 3] = 48 + (rest - tens * 10)
        return at + 4
      }

      if (value < 10000) {
        const high = (value / 100) | 0
        const low = value - high * 100
        const first = (high / 10) | 0
        const third = (low / 10) | 0
        target[at] = 0xa4
        target[at + 1] = 48 + first
        target[at + 2] = 48 + (high - first * 10)
        target[at + 3] = 48 + third
        target[at + 4] = 48 + (low - third * 10)
        return at + 5
      }
    }

    let cursor = at + 1
    let number = value
    if (number < 0) {
      target[cursor++] = 0x2d
      number = -number
    }

    const start = cursor
    if (number <= 0xffffffff) {
      while (number >= 10) {
        const next = (number / 10) >>> 0
        target[cursor++] = 48 + (number - next * 10)
        number = next
      }
    } else {
      while (number >= 10) {
        const next = Math.floor(number / 10)
        target[cursor++] = 48 + (number - next * 10)
        number = next
      }
    }

    target[cursor++] = 48 + number
    let left = start
    let right = cursor - 1
    while (left < right) {
      const swap = target[left] ?? 0
      target[left++] = target[right] ?? 0
      target[right--] = swap
    }

    target[at] = 0xa0 | (cursor - at - 1)
    return cursor
  }

  /**
   * Writes a string into a target buffer at offset and returns the next offset
   * @param target where the bytes go
   * @param at index to write at
   * @param value text to encode
   */
  public static writeString(
    target: Uint8Array,
    at: number,
    value: string,
  ): number {
    const length = value.length
    if (length < 0x40) {
      const header = length < 0x20 ? 1 : 2
      const start = at + header
      let ascii = true
      for (let index = 0; index < length; index++) {
        const code = value.charCodeAt(index)
        if (code >= 0x80) {
          ascii = false
          break
        }

        target[start + index] = code
      }

      if (ascii) {
        if (header === 1) {
          target[at] = 0xa0 | length
        } else {
          target[at] = 0xd9
          target[at + 1] = length
        }

        return start + length
      }
    }

    const most = 3 * length
    const reserved =
      length < 0x20 ? 1 : length < 0x100 ? 2 : length < 0x10000 ? 3 : 5
    const size = ShapeBytes.runtimeBytes.utf8Write(
      target,
      value,
      at + reserved,
      most,
    )
    const header = size < 0x20 ? 1 : size < 0x100 ? 2 : size < 0x10000 ? 3 : 5

    if (header !== reserved) {
      target.copyWithin(at + header, at + reserved, at + reserved + size)
    }

    if (header === 1) {
      target[at] = 0xa0 | size
    } else if (header === 2) {
      target[at] = 0xd9
      target[at + 1] = size
    } else if (header === 3) {
      target[at] = 0xda
      target[at + 1] = size >>> 8
      target[at + 2] = size
    } else {
      target[at] = 0xdb
      target[at + 1] = size >>> 24
      target[at + 2] = size >>> 16
      target[at + 3] = size >>> 8
      target[at + 4] = size
    }

    return at + header + size
  }

  /**
   * Writes binary bytes into a target buffer at offset and returns the next offset
   * @param target where the bytes go
   * @param at index to write at
   * @param value raw bytes to encode
   */
  public static writeBytes(
    target: Uint8Array,
    at: number,
    value: Uint8Array,
  ): number {
    const size = value.length
    let header: number
    if (size < 0x100) {
      target[at] = 0xc4
      target[at + 1] = size
      header = 2
    } else if (size < 0x10000) {
      target[at] = 0xc5
      target[at + 1] = size >>> 8
      target[at + 2] = size
      header = 3
    } else {
      target[at] = 0xc6
      target[at + 1] = size >>> 24
      target[at + 2] = size >>> 16
      target[at + 3] = size >>> 8
      target[at + 4] = size
      header = 5
    }

    if (size >= 24) target.set(value, at + header)
    else ByteBuf.copyBytes(value, 0, target, at + header, size)

    return at + header + size
  }

  /**
   * Copies raw bytes out of a MessagePack buffer
   * @param bytes backing buffer
   * @param start first byte
   * @param size byte count
   */
  public static copySlice(
    bytes: Uint8Array,
    start: number,
    size: number,
  ): Uint8Array {
    if (size > ShapeBytes.smallCopy) {
      return ByteCopy.of(bytes, start, start + size)
    }

    const copy = new Uint8Array(size)
    ByteBuf.copyBytes(bytes, start, copy, 0, size)
    return copy
  }

  /**
   * Joins several small byte arrays into one
   * @param parts byte arrays in order
   */
  public static join(parts: readonly Uint8Array[]): Uint8Array {
    let length = 0
    for (const part of parts) length += part.length

    const joined = new Uint8Array(length)
    let offset = 0
    for (const part of parts) {
      joined.set(part, offset)
      offset += part.length
    }

    return joined
  }

  /**
   * Decodes a short byte slice up to 24 bytes via chunked ASCII, falling back to UTF-8
   * @param bytes backing buffer
   * @param start first byte
   * @param length byte count
   */
  public static readShortString(
    bytes: Uint8Array,
    start: number,
    length: number,
  ): string {
    let high = 0
    for (let index = 0; index < length; index++) {
      high |= bytes[start + index] ?? 0
    }

    if ((high & 0x80) !== 0) {
      return ShapeBytes.runtimeBytes.utf8Slice(bytes, start, start + length)
    }

    return ShapeBytes.readAscii(bytes, start, length)
  }

  /**
   * Decodes a verified ASCII byte slice using chunked fromCharCode calls
   * @param bytes backing buffer
   * @param start first byte
   * @param length byte count
   */
  public static readAscii(
    bytes: Uint8Array,
    start: number,
    length: number,
  ): string {
    switch (length) {
      case 0:
        return ''
      case 1:
        return String.fromCharCode(bytes[start] ?? 0)
      case 2:
        return String.fromCharCode(bytes[start] ?? 0, bytes[start + 1] ?? 0)
      case 3:
        return String.fromCharCode(
          bytes[start] ?? 0,
          bytes[start + 1] ?? 0,
          bytes[start + 2] ?? 0,
        )
      case 4:
        return String.fromCharCode(
          bytes[start] ?? 0,
          bytes[start + 1] ?? 0,
          bytes[start + 2] ?? 0,
          bytes[start + 3] ?? 0,
        )
      case 5:
        return String.fromCharCode(
          bytes[start] ?? 0,
          bytes[start + 1] ?? 0,
          bytes[start + 2] ?? 0,
          bytes[start + 3] ?? 0,
          bytes[start + 4] ?? 0,
        )
      case 6:
        return String.fromCharCode(
          bytes[start] ?? 0,
          bytes[start + 1] ?? 0,
          bytes[start + 2] ?? 0,
          bytes[start + 3] ?? 0,
          bytes[start + 4] ?? 0,
          bytes[start + 5] ?? 0,
        )
      case 7:
        return String.fromCharCode(
          bytes[start] ?? 0,
          bytes[start + 1] ?? 0,
          bytes[start + 2] ?? 0,
          bytes[start + 3] ?? 0,
          bytes[start + 4] ?? 0,
          bytes[start + 5] ?? 0,
          bytes[start + 6] ?? 0,
        )
      case 8:
        return String.fromCharCode(
          bytes[start] ?? 0,
          bytes[start + 1] ?? 0,
          bytes[start + 2] ?? 0,
          bytes[start + 3] ?? 0,
          bytes[start + 4] ?? 0,
          bytes[start + 5] ?? 0,
          bytes[start + 6] ?? 0,
          bytes[start + 7] ?? 0,
        )
      default: {
        let result = ''
        let cursor = start
        const finish = start + length
        while (cursor + 4 <= finish) {
          result += String.fromCharCode(
            bytes[cursor] ?? 0,
            bytes[cursor + 1] ?? 0,
            bytes[cursor + 2] ?? 0,
            bytes[cursor + 3] ?? 0,
          )
          cursor += 4
        }

        const remaining = finish - cursor
        if (remaining === 1) {
          result += String.fromCharCode(bytes[cursor] ?? 0)
        } else if (remaining === 2) {
          result += String.fromCharCode(
            bytes[cursor] ?? 0,
            bytes[cursor + 1] ?? 0,
          )
        } else if (remaining === 3) {
          result += String.fromCharCode(
            bytes[cursor] ?? 0,
            bytes[cursor + 1] ?? 0,
            bytes[cursor + 2] ?? 0,
          )
        }

        return result
      }
    }
  }

  /**
   * Statements reading a big-endian float32 from bytes at at into a variable
   * @param target assignment target expression
   */
  public static emitReadFloat32(target: string): string {
    if (ShapeBytes.hostLittle) {
      return `su32[0] = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]; ${target} = sf32[0]; at += 4`
    }

    return `sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; ${target} = sv.getFloat32(0, false); at += 4`
  }

  /**
   * Statements reading a big-endian 64-bit float or bigint from bytes at at
   * @param kind typed view to load from
   * @param target assignment target expression
   */
  public static emitReadWord64(
    kind: 'f64' | 'i64' | 'u64',
    target: string,
  ): string {
    if (ShapeBytes.hostLittle) {
      const high =
        '(bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]'
      const low =
        '(bytes[at + 4] << 24) | (bytes[at + 5] << 16) | (bytes[at + 6] << 8) | bytes[at + 7]'
      if (kind === 'f64') {
        return `${DoubleWords.emit(high, low, target)}\nat += 8`
      }

      const view = kind === 'i64' ? 'si64' : 'su64'
      return `su32[1] = ${high}; su32[0] = ${low}; ${target} = ${view}[0]; at += 8`
    }

    const method =
      kind === 'f64'
        ? 'getFloat64'
        : kind === 'i64'
          ? 'getBigInt64'
          : 'getBigUint64'
    return `sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]; ${target} = sv.${method}(0, false); at += 8`
  }

  /**
   * Statements writing a big-endian 64-bit float or bigint into target at at
   * @param kind typed view to store into
   * @param value expression holding the value
   * @param tag suffix for temporary word variables
   */
  public static emitWriteWord64(
    kind: 'f64' | 'i64' | 'u64',
    value: string,
    tag: string,
  ): string {
    if (ShapeBytes.hostLittle) {
      const view = kind === 'f64' ? 'sf64' : kind === 'i64' ? 'si64' : 'su64'
      return `${view}[0] = ${value}; const wh_${tag} = su32[1]; const wl_${tag} = su32[0]; target[at] = wh_${tag} >>> 24; target[at + 1] = wh_${tag} >>> 16; target[at + 2] = wh_${tag} >>> 8; target[at + 3] = wh_${tag}; target[at + 4] = wl_${tag} >>> 24; target[at + 5] = wl_${tag} >>> 16; target[at + 6] = wl_${tag} >>> 8; target[at + 7] = wl_${tag}; at += 8`
    }

    const method =
      kind === 'f64'
        ? 'setFloat64'
        : kind === 'i64'
          ? 'setBigInt64'
          : 'setBigUint64'
    return `sv.${method}(0, ${value}, false); target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]; target[at + 4] = sb[4]; target[at + 5] = sb[5]; target[at + 6] = sb[6]; target[at + 7] = sb[7]; at += 8`
  }
}
