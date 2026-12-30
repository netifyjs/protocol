import { ByteBuf, Runtime, type RuntimeBytes } from '@netifyjs/netify'

import type {
  NumberField,
  NumberKind,
} from '../../../../../field/number/index.ts'
import { ByteCopy } from '../../../../bytes/copy/index.ts'

/**
 * Low-level byte emission and runtime scratch helpers for compiled shapes
 * @class
 */
export class DirectBits {
  /**
   * Shared 8-byte scratch array for float and 64-bit conversions
   */
  public static readonly scratchBytes: Uint8Array = new Uint8Array(8)

  /**
   * DataView over the shared 8-byte scratch array
   */
  public static readonly scratchView: DataView = new DataView(
    DirectBits.scratchBytes.buffer,
  )

  /**
   * Uint32 view over the shared 8-byte scratch array
   */
  public static readonly scratchU32: Uint32Array = new Uint32Array(
    DirectBits.scratchBytes.buffer,
  )

  /**
   * Float32 view over the shared 8-byte scratch array
   */
  public static readonly scratchF32: Float32Array = new Float32Array(
    DirectBits.scratchBytes.buffer,
  )

  /**
   * Float64 view over the shared 8-byte scratch array
   */
  public static readonly scratchF64: Float64Array = new Float64Array(
    DirectBits.scratchBytes.buffer,
  )

  /**
   * BigInt64 view over the shared 8-byte scratch array
   */
  public static readonly scratchI64: BigInt64Array = new BigInt64Array(
    DirectBits.scratchBytes.buffer,
  )

  /**
   * BigUint64 view over the shared 8-byte scratch array
   */
  public static readonly scratchU64: BigUint64Array = new BigUint64Array(
    DirectBits.scratchBytes.buffer,
  )

  /**
   * Whether the host CPU uses little-endian byte order
   */
  public static readonly hostLittle: boolean =
    new Uint16Array(new Uint8Array([1, 0]).buffer)[0] === 1

  /**
   * Cached runtime byte helpers
   */
  public static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Deepest nested packet allowed
   */
  public static readonly deepest: number = 256

  /**
   * Largest small copy made with new Uint8Array and copyBytes
   */
  private static readonly smallCopy: number = 192

  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Copies raw bytes out of an incoming frame
   * @param bytes backing array
   * @param start first byte
   * @param size byte count
   */
  public static copySlice(
    bytes: Uint8Array,
    start: number,
    size: number,
  ): Uint8Array {
    if (size > DirectBits.smallCopy) {
      return ByteCopy.of(bytes, start, start + size)
    }

    const copy = new Uint8Array(size)
    ByteBuf.copyBytes(bytes, start, copy, 0, size)
    return copy
  }

  /**
   * Decodes a UTF-8 byte range with an inline ASCII fast path for short text
   * @param bytes backing array
   * @param start first byte
   * @param length byte count
   */
  public static readUtf8(
    bytes: Uint8Array,
    start: number,
    length: number,
  ): string {
    if (length === 0) return ''

    const finish = start + length
    if (length <= 24) {
      switch (length) {
        case 1: {
          const first = bytes[start] ?? 0
          if (first < 0x80) return String.fromCharCode(first)
          break
        }

        case 2: {
          const first = bytes[start] ?? 0
          const second = bytes[start + 1] ?? 0
          if (((first | second) & 0x80) === 0) {
            return String.fromCharCode(first, second)
          }

          break
        }

        case 3: {
          const first = bytes[start] ?? 0
          const second = bytes[start + 1] ?? 0
          const third = bytes[start + 2] ?? 0
          if (((first | second | third) & 0x80) === 0) {
            return String.fromCharCode(first, second, third)
          }

          break
        }

        case 4: {
          const first = bytes[start] ?? 0
          const second = bytes[start + 1] ?? 0
          const third = bytes[start + 2] ?? 0
          const fourth = bytes[start + 3] ?? 0
          if (((first | second | third | fourth) & 0x80) === 0) {
            return String.fromCharCode(first, second, third, fourth)
          }

          break
        }

        case 5: {
          const first = bytes[start] ?? 0
          const second = bytes[start + 1] ?? 0
          const third = bytes[start + 2] ?? 0
          const fourth = bytes[start + 3] ?? 0
          const fifth = bytes[start + 4] ?? 0
          if (((first | second | third | fourth | fifth) & 0x80) === 0) {
            return String.fromCharCode(first, second, third, fourth, fifth)
          }

          break
        }

        case 6: {
          const first = bytes[start] ?? 0
          const second = bytes[start + 1] ?? 0
          const third = bytes[start + 2] ?? 0
          const fourth = bytes[start + 3] ?? 0
          const fifth = bytes[start + 4] ?? 0
          const sixth = bytes[start + 5] ?? 0
          if (
            ((first | second | third | fourth | fifth | sixth) & 0x80) ===
            0
          ) {
            return String.fromCharCode(
              first,
              second,
              third,
              fourth,
              fifth,
              sixth,
            )
          }

          break
        }

        case 7: {
          const first = bytes[start] ?? 0
          const second = bytes[start + 1] ?? 0
          const third = bytes[start + 2] ?? 0
          const fourth = bytes[start + 3] ?? 0
          const fifth = bytes[start + 4] ?? 0
          const sixth = bytes[start + 5] ?? 0
          const seventh = bytes[start + 6] ?? 0
          if (
            ((first | second | third | fourth | fifth | sixth | seventh) &
              0x80) ===
            0
          ) {
            return String.fromCharCode(
              first,
              second,
              third,
              fourth,
              fifth,
              sixth,
              seventh,
            )
          }

          break
        }

        case 8: {
          const first = bytes[start] ?? 0
          const second = bytes[start + 1] ?? 0
          const third = bytes[start + 2] ?? 0
          const fourth = bytes[start + 3] ?? 0
          const fifth = bytes[start + 4] ?? 0
          const sixth = bytes[start + 5] ?? 0
          const seventh = bytes[start + 6] ?? 0
          const eighth = bytes[start + 7] ?? 0
          if (
            ((first |
              second |
              third |
              fourth |
              fifth |
              sixth |
              seventh |
              eighth) &
              0x80) ===
            0
          ) {
            return String.fromCharCode(
              first,
              second,
              third,
              fourth,
              fifth,
              sixth,
              seventh,
              eighth,
            )
          }

          break
        }

        default: {
          let text = ''
          let cursor = start
          while (cursor + 4 <= finish) {
            const first = bytes[cursor] ?? 0
            const second = bytes[cursor + 1] ?? 0
            const third = bytes[cursor + 2] ?? 0
            const fourth = bytes[cursor + 3] ?? 0
            if (((first | second | third | fourth) & 0x80) !== 0) {
              return DirectBits.runtimeBytes.utf8Slice(bytes, start, finish)
            }

            text += String.fromCharCode(first, second, third, fourth)
            cursor += 4
          }

          const remaining = finish - cursor
          if (remaining === 1) {
            const first = bytes[cursor] ?? 0
            if (first >= 0x80) {
              return DirectBits.runtimeBytes.utf8Slice(bytes, start, finish)
            }

            text += String.fromCharCode(first)
          } else if (remaining === 2) {
            const first = bytes[cursor] ?? 0
            const second = bytes[cursor + 1] ?? 0
            if (((first | second) & 0x80) !== 0) {
              return DirectBits.runtimeBytes.utf8Slice(bytes, start, finish)
            }

            text += String.fromCharCode(first, second)
          } else if (remaining === 3) {
            const first = bytes[cursor] ?? 0
            const second = bytes[cursor + 1] ?? 0
            const third = bytes[cursor + 2] ?? 0
            if (((first | second | third) & 0x80) !== 0) {
              return DirectBits.runtimeBytes.utf8Slice(bytes, start, finish)
            }

            text += String.fromCharCode(first, second, third)
          }

          return text
        }
      }
    }

    return DirectBits.runtimeBytes.utf8Slice(bytes, start, finish)
  }

  /**
   * Byte width of a fixed-size integer kind, or null
   * @param kind number field kind
   */
  public static integerWidth(kind: NumberKind): 1 | 2 | 4 | null {
    if (kind === 'int8' || kind === 'uint8') return 1
    if (kind === 'int16' || kind === 'uint16') return 2
    if (kind === 'int32' || kind === 'uint32') return 4
    return null
  }

  /**
   * Statements reading a fixed-size integer straight off bytes
   * @param kind number field kind
   * @param value local variable to receive it
   * @param little whether multi-byte numbers are little endian
   * @param checked whether a coalesced bounds check already covers this field
   */
  public static emitReadInteger(
    kind: NumberKind,
    value: string,
    little: boolean,
    checked = false,
  ): string | null {
    if (kind === 'uint8') {
      return checked
        ? `const ${value} = bytes[at++]`
        : `if (at >= end) throw new Failure('Packet is too short')\nconst ${value} = bytes[at++]`
    }

    if (kind === 'int8') {
      return checked
        ? `const ${value} = (bytes[at++] << 24) >> 24`
        : `if (at >= end) throw new Failure('Packet is too short')\nconst ${value} = (bytes[at++] << 24) >> 24`
    }

    if (kind === 'uint16') {
      const expr = little
        ? 'bytes[at] | (bytes[at + 1] << 8)'
        : '(bytes[at] << 8) | bytes[at + 1]'
      return checked
        ? `const ${value} = ${expr}\nat += 2`
        : `if (at + 2 > end) throw new Failure('Packet is too short')\nconst ${value} = ${expr}\nat += 2`
    }

    if (kind === 'int16') {
      const expr = little
        ? '((bytes[at] | (bytes[at + 1] << 8)) << 16) >> 16'
        : '(((bytes[at] << 8) | bytes[at + 1]) << 16) >> 16'
      return checked
        ? `const ${value} = ${expr}\nat += 2`
        : `if (at + 2 > end) throw new Failure('Packet is too short')\nconst ${value} = ${expr}\nat += 2`
    }

    if (kind === 'uint32') {
      const expr = little
        ? '(bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0'
        : '((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0'
      return checked
        ? `const ${value} = ${expr}\nat += 4`
        : `if (at + 4 > end) throw new Failure('Packet is too short')\nconst ${value} = ${expr}\nat += 4`
    }

    if (kind === 'int32') {
      const expr = little
        ? '(bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) | 0'
        : '((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) | 0'
      return checked
        ? `const ${value} = ${expr}\nat += 4`
        : `if (at + 4 > end) throw new Failure('Packet is too short')\nconst ${value} = ${expr}\nat += 4`
    }

    return null
  }

  /**
   * Statements reading an unsigned length prefix off bytes
   * @param prefix prefix width in bytes
   * @param target local variable to receive the length
   * @param little whether multi-byte numbers are little endian
   * @param checked whether a coalesced bounds check already covers this field
   */
  public static emitReadPrefix(
    prefix: 1 | 2 | 4,
    target: string,
    little: boolean,
    checked = false,
  ): string {
    if (prefix === 1) {
      return checked
        ? `const ${target} = bytes[at++]`
        : `if (at >= end) throw new Failure('Packet is too short')\nconst ${target} = bytes[at++]`
    }

    if (prefix === 2) {
      const expr = little
        ? 'bytes[at] | (bytes[at + 1] << 8)'
        : '(bytes[at] << 8) | bytes[at + 1]'
      return checked
        ? `const ${target} = ${expr}\nat += 2`
        : `if (at + 2 > end) throw new Failure('Packet is too short')\nconst ${target} = ${expr}\nat += 2`
    }

    const expr = little
      ? '(bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0'
      : '((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0'
    return checked
      ? `const ${target} = ${expr}\nat += 4`
      : `if (at + 4 > end) throw new Failure('Packet is too short')\nconst ${target} = ${expr}\nat += 4`
  }

  /**
   * Statements storing an unsigned 1, 2 or 4 byte integer at an offset expression
   * @param at expression for the first target byte index
   * @param width bytes to write
   * @param value expression for the number
   * @param little whether multi-byte numbers are little endian
   */
  public static emitPutInteger(
    at: string,
    width: 1 | 2 | 4,
    value: string,
    little: boolean,
  ): string {
    if (width === 1) return `target[${at}] = ${value}`
    if (width === 2) {
      return little
        ? `target[${at}] = ${value}\ntarget[${at} + 1] = ${value} >>> 8`
        : `target[${at}] = ${value} >>> 8\ntarget[${at} + 1] = ${value}`
    }

    return little
      ? `target[${at}] = ${value}\ntarget[${at} + 1] = ${value} >>> 8\ntarget[${at} + 2] = ${value} >>> 16\ntarget[${at} + 3] = ${value} >>> 24`
      : `target[${at}] = ${value} >>> 24\ntarget[${at} + 1] = ${value} >>> 16\ntarget[${at} + 2] = ${value} >>> 8\ntarget[${at} + 3] = ${value}`
  }

  /**
   * Reader and writer method name for a number width
   * @param kind width and sort of number
   */
  public static numberMethod(kind: NumberKind): string {
    if (kind === 'varint') return 'varInt'
    if (kind === 'varuint') return 'varUint'
    return kind
  }

  /**
   * Condition that fails if a value does not fit a number field
   * @param field number field descriptor
   * @param value local variable holding the value
   */
  public static numberCheck(field: NumberField, value: string): string {
    if (!field.narrowed) {
      switch (field.kind) {
        case 'uint8':
          return `typeof ${value} !== 'number' || (${value} & 0xff) !== ${value}`
        case 'uint16':
          return `typeof ${value} !== 'number' || (${value} & 0xffff) !== ${value}`
        case 'int8':
          return `typeof ${value} !== 'number' || ((${value} << 24) >> 24) !== ${value}`
        case 'int16':
          return `typeof ${value} !== 'number' || ((${value} << 16) >> 16) !== ${value}`
        case 'int32':
          return `typeof ${value} !== 'number' || (${value} | 0) !== ${value}`
        case 'uint32':
          return `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value}`
        case 'float64':
          return `typeof ${value} !== 'number' || !Number.isFinite(${value})`
        case 'varint':
          return `typeof ${value} !== 'number' || !Number.isSafeInteger(${value})`
        case 'varuint':
          return `typeof ${value} !== 'number' || !Number.isSafeInteger(${value}) || ${value} < 0`
        case 'float32':
          break
      }
    }

    const min = String(field.min)
    const max = String(field.max)
    if (!field.whole) {
      return `typeof ${value} !== 'number' || !Number.isFinite(${value}) || ${value} < ${min} || ${value} > ${max}`
    }

    if (field.kind === 'uint32') {
      return `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
    }

    if (field.kind === 'varint' || field.kind === 'varuint') {
      return `typeof ${value} !== 'number' || !Number.isInteger(${value}) || ${value} < ${min} || ${value} > ${max}`
    }

    return `typeof ${value} !== 'number' || (${value} | 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
  }
}
