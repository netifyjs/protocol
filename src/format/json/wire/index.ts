import { Runtime, type RuntimeBytes } from '@netifyjs/netify'

import type { NumberField } from '../../../field/number/index.ts'

/**
 * Shared wire constants, byte matching and code emission helpers for JSON
 * @class
 */
export class JsonWire {
  /**
   * Text needing no JSON escaping
   */
  public static readonly plainText: RegExp =
    /^[\u0020-\u0021\u0023-\u005b\u005d-\ud7ff\ue000-\ufffd]*$/

  /**
   * Deepest nesting allowed in JSON values
   */
  public static readonly deepest: number = 256

  /**
   * Longest text written a character at a time
   */
  public static readonly shortText: number = 64

  /**
   * Bytes of text read one by one
   */
  public static readonly scannedText: number = Runtime.isBun ? 128 : 256

  /**
   * Characters that need a full parse
   */
  public static readonly specialText: RegExp =
    /* eslint-disable-next-line no-control-regex */
    /[\\\x00-\x1f]/

  /**
   * Exact IEEE-754 powers of ten up to 1e15 for decimal float parsing
   */
  public static readonly pow10: readonly number[] = [
    1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13,
    1e14, 1e15,
  ]

  /**
   * Encodes static wire tags once
   */
  private static readonly textEncoder: TextEncoder = new TextEncoder()

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Index just past a value's last byte, or -1
   * @param bytes backing array
   * @param start first byte of the value
   * @param end index just past the packet
   */
  public static skip(bytes: Uint8Array, start: number, end: number): number {
    let depth = 0
    let at = start

    while (at < end) {
      const byte = bytes[at] ?? 0
      if (byte === 0x22) {
        at += 1
        while (at < end && bytes[at] !== 0x22) at += bytes[at] === 0x5c ? 2 : 1
        if (at >= end) return -1
      } else if (byte === 0x5b || byte === 0x7b) {
        depth += 1
      } else if (byte === 0x5d || byte === 0x7d) {
        if (depth === 0) return at
        depth -= 1
      } else if (byte === 0x2c && depth === 0) {
        return at
      }

      at += 1
    }

    return -1
  }

  /**
   * First offset of a byte before end, or -1
   * @param bytes backing array
   * @param byte byte value to look for
   * @param start first index to check
   * @param end index just past the slice
   */
  public static findByte(
    bytes: Uint8Array,
    byte: number,
    start: number,
    end: number,
  ): number {
    if (start >= end) return -1
    if (end === bytes.length) return bytes.indexOf(byte, start)

    const hit = bytes.subarray(start, end).indexOf(byte)
    return hit < 0 ? -1 : start + hit
  }

  /**
   * Encodes a constant string as UTF-8 bytes
   * @param text string to encode
   */
  public static encodeUtf8(text: string): Uint8Array {
    return JsonWire.textEncoder.encode(text)
  }

  /**
   * Whether bytes at an offset match a constant array
   * @param bytes backing array
   * @param at starting offset
   * @param expected bytes to match
   */
  public static matches(
    bytes: Uint8Array,
    at: number,
    expected: Uint8Array,
  ): boolean {
    for (let index = 0; index < expected.length; index++) {
      if (bytes[at + index] !== expected[index]) return false
    }

    return true
  }

  /**
   * Reads a packet's tag name from raw JSON frame bytes, or null
   * @param bytes encoded wire frame
   * @param prefix pre-encoded opening tag bytes up to the opening quote
   * @param runtimeBytes runtime byte conversion helpers
   */
  public static readPacketName(
    bytes: Uint8Array,
    prefix: Uint8Array,
    runtimeBytes: RuntimeBytes,
  ): string | null {
    let start = 0
    const end = bytes.length
    while (start < end) {
      const byte = bytes[start] ?? 0
      if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d) {
        start += 1
        continue
      }

      break
    }

    if (
      start + prefix.length >= end ||
      !JsonWire.matches(bytes, start, prefix)
    ) {
      return null
    }

    const from = start + prefix.length
    let close = from
    let escaped = false
    while (close < end) {
      const byte = bytes[close] ?? 0
      if (byte === 0x5c) {
        escaped = true
        close += 2
        continue
      }

      if (byte === 0x22) break
      if (byte < 0x20) return null

      close += 1
    }

    if (close >= end) return null

    if (escaped) {
      try {
        const parsed: unknown = JSON.parse(
          runtimeBytes.utf8Slice(bytes, from - 1, close + 1),
        )
        if (typeof parsed !== 'string') return null

        return parsed
      } catch {
        return null
      }
    }

    return runtimeBytes.utf8Slice(bytes, from, close)
  }

  /**
   * Boolean expression checking the next bytes match a constant sequence
   * @param expected bytes to match
   */
  public static emitByteCondition(expected: Uint8Array): string {
    const length = expected.length
    const checks: string[] = [`at + ${String(length)} <= end`]
    for (let index = 0; index < length; index++) {
      checks.push(
        `bytes[at + ${String(index)}] === ${String(expected[index] ?? 0)}`,
      )
    }

    return checks.join(' && ')
  }

  /**
   * Statements checking the next bytes match a constant sequence
   * @param expected bytes to match
   */
  public static emitByteMatch(expected: Uint8Array): string {
    const length = expected.length
    const checks: string[] = [`at + ${String(length)} > end`]
    for (let index = 0; index < length; index++) {
      checks.push(
        `bytes[at + ${String(index)}] !== ${String(expected[index] ?? 0)}`,
      )
    }

    return `if (${checks.join(' || ')}) return null\nat += ${String(length)}`
  }

  /**
   * Statements writing a constant byte slice into target at at
   * @param chunk constant bytes
   * @param name bound variable name for large chunks
   */
  public static emitStaticBytes(chunk: Uint8Array, name: string): string[] {
    const length = chunk.length
    if (length > 24) {
      return [`target.set(${name}, at)`, `at += ${String(length)}`]
    }

    const lines: string[] = []
    for (let index = 0; index < length; index++) {
      lines.push(`target[at + ${String(index)}] = ${String(chunk[index] ?? 0)}`)
    }

    lines.push(`at += ${String(length)}`)
    return lines
  }

  /**
   * Statements writing an unsigned integer as ASCII digits into target at at
   * @param value local variable holding the integer
   * @param tag suffix for helper variables
   * @param max largest possible magnitude
   */
  public static emitWriteUint(
    value: string,
    tag: string,
    max: number = Number.MAX_SAFE_INTEGER,
  ): string[] {
    if (max < 10) return [`target[at++] = 48 + ${value}`]

    const two = `const q${tag} = (${value} / 10) | 0; target[at++] = 48 + q${tag}; target[at++] = 48 + (${value} - q${tag} * 10)`
    if (max < 100) {
      return [
        `if (${value} < 10) { target[at++] = 48 + ${value} }`,
        `else { ${two} }`,
      ]
    }

    const three = `const q${tag} = (${value} / 100) | 0; const r${tag} = ${value} - q${tag} * 100; const t${tag} = (r${tag} / 10) | 0; target[at++] = 48 + q${tag}; target[at++] = 48 + t${tag}; target[at++] = 48 + (r${tag} - t${tag} * 10)`
    if (max < 1000) {
      return [
        `if (${value} < 10) { target[at++] = 48 + ${value} }`,
        `else if (${value} < 100) { ${two} }`,
        `else { ${three} }`,
      ]
    }

    const four = `const q${tag} = (${value} / 100) | 0; const r${tag} = ${value} - q${tag} * 100; const a${tag} = (q${tag} / 10) | 0; const b${tag} = (r${tag} / 10) | 0; target[at++] = 48 + a${tag}; target[at++] = 48 + (q${tag} - a${tag} * 10); target[at++] = 48 + b${tag}; target[at++] = 48 + (r${tag} - b${tag} * 10)`
    if (max < 10000) {
      return [
        `if (${value} < 10) { target[at++] = 48 + ${value} }`,
        `else if (${value} < 100) { ${two} }`,
        `else if (${value} < 1000) { ${three} }`,
        `else { ${four} }`,
      ]
    }

    const divide =
      max <= 0xffffffff ? `(n${tag} / 10) >>> 0` : `Math.floor(n${tag} / 10)`
    return [
      `if (${value} < 10) { target[at++] = 48 + ${value} }`,
      `else if (${value} < 100) { ${two} }`,
      `else if (${value} < 1000) { ${three} }`,
      `else if (${value} < 10000) { ${four} }`,
      `else { let n${tag} = ${value}; const s${tag} = at; while (n${tag} >= 10) { const q${tag} = ${divide}; target[at++] = 48 + (n${tag} - q${tag} * 10); n${tag} = q${tag} } target[at++] = 48 + n${tag}; let lo${tag} = s${tag}; let hi${tag} = at - 1; while (lo${tag} < hi${tag}) { const tmp${tag} = target[lo${tag}]; target[lo${tag}++] = target[hi${tag}]; target[hi${tag}--] = tmp${tag} } }`,
    ]
  }

  /**
   * Decodes a verified ASCII byte slice using chunked fromCharCode calls
   * @param bytes backing array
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
   * Condition that fails if a value does not fit a number field
   * @param field the number field
   * @param value local variable holding the number
   */
  public static numberCheck(field: NumberField, value: string): string {
    const min = String(field.min)
    const max = String(field.max)
    if (!field.whole) {
      if (!field.narrowed && field.kind === 'float64') {
        return `typeof ${value} !== 'number' || !Number.isFinite(${value})`
      }

      return `typeof ${value} !== 'number' || !Number.isFinite(${value}) || ${value} < ${min} || ${value} > ${max}`
    }

    if (!field.narrowed) {
      if (field.kind === 'uint8') {
        return `typeof ${value} !== 'number' || (${value} & 0xff) !== ${value}`
      }

      if (field.kind === 'int8') {
        return `typeof ${value} !== 'number' || ((${value} << 24) >> 24) !== ${value}`
      }

      if (field.kind === 'uint16') {
        return `typeof ${value} !== 'number' || (${value} & 0xffff) !== ${value}`
      }

      if (field.kind === 'int16') {
        return `typeof ${value} !== 'number' || ((${value} << 16) >> 16) !== ${value}`
      }

      if (field.kind === 'int32') {
        return `typeof ${value} !== 'number' || (${value} | 0) !== ${value}`
      }

      if (field.kind === 'uint32') {
        return `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value}`
      }

      if (field.kind === 'varint') {
        return `typeof ${value} !== 'number' || !Number.isSafeInteger(${value})`
      }

      return `typeof ${value} !== 'number' || !Number.isSafeInteger(${value}) || ${value} < 0`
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
