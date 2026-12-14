import { ByteBuf, Runtime, type RuntimeBytes } from '@netifyjs/netify'

import type { FieldType } from '../../../../field/base/index.ts'
import { BigIntField } from '../../../../field/bigint/index.ts'
import { BooleanField } from '../../../../field/boolean/index.ts'
import { BytesField } from '../../../../field/bytes/index.ts'
import { ChoiceField } from '../../../../field/choice/index.ts'
import { DateField } from '../../../../field/date/index.ts'
import { FallbackField } from '../../../../field/fallback/index.ts'
import { FlagsField } from '../../../../field/flags/index.ts'
import { LiteralField } from '../../../../field/literal/index.ts'
import { NumberField, type NumberKind } from '../../../../field/number/index.ts'
import { QuantizedField } from '../../../../field/quantized/index.ts'
import { UuidField } from '../../../../field/uuid/index.ts'
import { BinaryFieldInspector } from '../../inspect/index.ts'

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
    if (size > DirectBits.smallCopy) return bytes.slice(start, start + size)

    const copy = new Uint8Array(size)
    ByteBuf.copyBytes(bytes, start, copy, 0, size)
    return copy
  }

  /**
   * Fixed wire byte width of a field supported by direct reads, or null
   * @param field field descriptor
   */
  public static fixedWidth(field: FieldType<unknown>): number | null {
    if (field instanceof NumberField) {
      if (field.kind === 'varint' || field.kind === 'varuint') return null

      return BinaryFieldInspector.widths[field.kind]
    }

    if (field instanceof BigIntField) return 8
    if (field instanceof QuantizedField) return field.width
    if (field instanceof BooleanField) return 1
    if (ChoiceField.is(field)) return field.width
    if (field instanceof LiteralField) return 0
    if (FallbackField.is(field)) return DirectBits.fixedWidth(field.inner)
    if (field instanceof BytesField) return field.fixed
    if (field instanceof UuidField) return UuidField.byteLength
    if (FlagsField.is(field)) return field.width
    if (field instanceof DateField) return 8
    return null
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
