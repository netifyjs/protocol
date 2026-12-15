import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'

/**
 * A 128 bit UUID stored as 16 raw bytes on binary wires and canonical text on text wires
 * @class
 */
export class UuidField extends FieldType<string> {
  /**
   * Byte length of a UUID on binary wires
   */
  public static readonly byteLength: number = 16

  /**
   * Character length of a canonical UUID string
   */
  public static readonly textLength: number = 36

  /**
   * Nibble lookup table indexed by ASCII code, -1 for non-hex bytes
   */
  private static readonly hexValue: Int8Array = ((): Int8Array => {
    const table = new Int8Array(128).fill(-1)
    for (let code = 48; code <= 57; code++) table[code] = code - 48
    for (let code = 65; code <= 70; code++) table[code] = code - 55
    for (let code = 97; code <= 102; code++) table[code] = code - 87
    return table
  })()

  /**
   * Lowercase two-character hex pair for every byte value
   */
  private static readonly hexByte: readonly string[] = Array.from(
    { length: 256 },
    (_: unknown, index: number): string => index.toString(16).padStart(2, '0'),
  )

  /**
   * @param rules extra rules on top of its own
   */
  public constructor(rules: readonly Rule<never>[] = []) {
    super('uuid', rules)
  }

  /**
   * Whether a string is a valid hyphenated UUID
   * @param value candidate string
   */
  public static isValid(value: string): boolean {
    if (value.length !== UuidField.textLength) return false
    if (
      value.charCodeAt(8) !== 0x2d ||
      value.charCodeAt(13) !== 0x2d ||
      value.charCodeAt(18) !== 0x2d ||
      value.charCodeAt(23) !== 0x2d
    ) {
      return false
    }

    const table = UuidField.hexValue
    for (let index = 0; index < UuidField.textLength; index++) {
      if (index === 8 || index === 13 || index === 18 || index === 23) continue

      const code = value.charCodeAt(index)
      if (code >= 128 || table[code] === -1) return false
    }

    return true
  }

  /**
   * Normalises a valid UUID string to lowercase without allocating if already lowercase
   * @param value valid UUID string
   */
  public static normalise(value: string): string {
    for (let index = 0; index < UuidField.textLength; index++) {
      const code = value.charCodeAt(index)
      if (code >= 65 && code <= 70) return value.toLowerCase()
    }

    return value
  }

  /**
   * Encodes a valid UUID string into 36 lowercase ASCII bytes at offset, false if invalid
   * @param value UUID string
   * @param target destination array
   * @param offset first byte to write
   */
  public static writeText(
    value: string,
    target: Uint8Array,
    offset: number,
  ): boolean {
    if (value.length !== UuidField.textLength) return false
    if (
      value.charCodeAt(8) !== 0x2d ||
      value.charCodeAt(13) !== 0x2d ||
      value.charCodeAt(18) !== 0x2d ||
      value.charCodeAt(23) !== 0x2d
    ) {
      return false
    }

    const table = UuidField.hexValue
    for (let index = 0; index < UuidField.textLength; index++) {
      if (index === 8 || index === 13 || index === 18 || index === 23) {
        target[offset + index] = 0x2d
        continue
      }

      const code = value.charCodeAt(index)
      if (code >= 128 || table[code] === -1) return false

      target[offset + index] = code >= 65 && code <= 70 ? code + 32 : code
    }

    return true
  }

  /**
   * Checks 36 raw UUID bytes, returning -1 if invalid, 0 if lowercase, or 1 if uppercase hex appears
   * @param bytes source array
   * @param offset first byte of the UUID text
   */
  public static checkTextBytes(bytes: Uint8Array, offset: number): number {
    if (
      bytes[offset + 8] !== 0x2d ||
      bytes[offset + 13] !== 0x2d ||
      bytes[offset + 18] !== 0x2d ||
      bytes[offset + 23] !== 0x2d
    ) {
      return -1
    }

    const table = UuidField.hexValue
    let hasUpper = 0
    for (let index = 0; index < UuidField.textLength; index++) {
      if (index === 8 || index === 13 || index === 18 || index === 23) continue

      const code = bytes[offset + index] ?? 128
      if (code >= 128 || table[code] === -1) return -1
      if (code >= 65 && code <= 70) hasUpper = 1
    }

    return hasUpper
  }

  /**
   * Encodes a valid UUID string into 16 raw bytes at offset, false if invalid
   * @param value UUID string
   * @param target destination array
   * @param offset first byte to write
   */
  public static writeBytes(
    value: string,
    target: Uint8Array,
    offset: number,
  ): boolean {
    if (value.length !== UuidField.textLength) return false
    if (
      value.charCodeAt(8) !== 0x2d ||
      value.charCodeAt(13) !== 0x2d ||
      value.charCodeAt(18) !== 0x2d ||
      value.charCodeAt(23) !== 0x2d
    ) {
      return false
    }

    const table = UuidField.hexValue
    let cursor = 0
    for (let index = 0; index < UuidField.byteLength; index++) {
      if (cursor === 8 || cursor === 13 || cursor === 18 || cursor === 23) {
        cursor += 1
      }

      const hiCode = value.charCodeAt(cursor)
      const loCode = value.charCodeAt(cursor + 1)
      if (hiCode >= 128 || loCode >= 128) return false

      const hi = table[hiCode] ?? -1
      const lo = table[loCode] ?? -1
      if (hi < 0 || lo < 0) return false

      target[offset + index] = (hi << 4) | lo
      cursor += 2
    }

    return true
  }

  /**
   * Formats 16 raw bytes at offset as a canonical lowercase UUID string
   * @param bytes source array
   * @param offset first byte of the UUID
   */
  public static readBytes(bytes: Uint8Array, offset: number): string {
    const hex = UuidField.hexByte
    return (
      (hex[bytes[offset] ?? 0] ?? '00') +
      (hex[bytes[offset + 1] ?? 0] ?? '00') +
      (hex[bytes[offset + 2] ?? 0] ?? '00') +
      (hex[bytes[offset + 3] ?? 0] ?? '00') +
      '-' +
      (hex[bytes[offset + 4] ?? 0] ?? '00') +
      (hex[bytes[offset + 5] ?? 0] ?? '00') +
      '-' +
      (hex[bytes[offset + 6] ?? 0] ?? '00') +
      (hex[bytes[offset + 7] ?? 0] ?? '00') +
      '-' +
      (hex[bytes[offset + 8] ?? 0] ?? '00') +
      (hex[bytes[offset + 9] ?? 0] ?? '00') +
      '-' +
      (hex[bytes[offset + 10] ?? 0] ?? '00') +
      (hex[bytes[offset + 11] ?? 0] ?? '00') +
      (hex[bytes[offset + 12] ?? 0] ?? '00') +
      (hex[bytes[offset + 13] ?? 0] ?? '00') +
      (hex[bytes[offset + 14] ?? 0] ?? '00') +
      (hex[bytes[offset + 15] ?? 0] ?? '00')
    )
  }

  /**
   * Every UUID byte sequence maps cleanly to a valid canonical string
   */
  protected limited(): boolean {
    return false
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    if (typeof value !== 'string' || !UuidField.isValid(value)) {
      return 'UUID is invalid'
    }

    return null
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): UuidField {
    return new UuidField(rules)
  }
}
