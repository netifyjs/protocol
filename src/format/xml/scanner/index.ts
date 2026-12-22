import { DecoderError, Runtime, type RuntimeBytes } from '@netifyjs/netify'

import type { NumberField } from '../../../field/number/index.ts'

/**
 * XML tag scanning, depth checking and shared validation helpers
 * @class
 */
export class XmlScanner {
  /**
   * Encodes static XML tag bytes once at registration
   */
  public static readonly textEncoder: TextEncoder = new TextEncoder()

  /**
   * Deepest XML element nesting allowed before parsing
   */
  public static readonly deepest: number = 256

  /**
   * Bytes of text read one by one
   */
  public static readonly scannedText: number = Runtime.isBun ? 128 : 256

  /**
   * Characters that need a full parse
   */
  public static readonly special: RegExp =
    /* eslint-disable-next-line no-control-regex */
    /[&>\x00-\x1f\uf000-\uffff]/

  /**
   * Exact IEEE-754 powers of ten up to 1e15 for decimal float parsing
   */
  public static readonly pow10: readonly number[] = [
    1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13,
    1e14, 1e15,
  ]

  /**
   * Plain numbers in JSON's grammar
   */
  public static readonly decimal: RegExp =
    /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/

  /**
   * Doctypes, which could declare entities
   */
  private static readonly doctype: RegExp = /<!DOCTYPE/i

  /**
   * Cached runtime byte helpers
   */
  private static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Whether an XML document contains a doctype declaration
   * @param text raw XML document
   */
  public static hasDoctype(text: string): boolean {
    return text.includes('<!') && XmlScanner.doctype.test(text)
  }

  /**
   * Rejects XML text nested past the element depth limit before parsing
   * @param text raw XML document
   */
  public static checkDepth(text: string): void {
    const length = text.length
    let depth = 0
    let index = 0

    while (index < length) {
      const open = text.indexOf('<', index)
      if (open < 0) return

      const next = open + 1
      if (next >= length) return

      const code = text.charCodeAt(next)
      if (code === 0x21) {
        if (text.startsWith('<!--', open)) {
          const end = text.indexOf('-->', open + 4)
          if (end < 0) return
          index = end + 3
          continue
        }

        if (text.startsWith('<![CDATA[', open)) {
          const end = text.indexOf(']]>', open + 9)
          if (end < 0) return
          index = end + 3
          continue
        }

        const end = text.indexOf('>', next)
        if (end < 0) return
        index = end + 1
        continue
      }

      if (code === 0x3f) {
        const end = text.indexOf('?>', open + 2)
        if (end < 0) return
        index = end + 2
        continue
      }

      if (code === 0x2f) {
        if (depth > 0) depth -= 1

        const end = text.indexOf('>', next + 1)
        if (end < 0) return
        index = end + 1
        continue
      }

      let cursor = next
      let quote = 0
      while (cursor < length) {
        const current = text.charCodeAt(cursor)
        if (quote !== 0) {
          if (current === quote) quote = 0
        } else if (current === 0x22 || current === 0x27) {
          quote = current
        } else if (current === 0x3e) {
          break
        }

        cursor += 1
      }

      if (cursor >= length) return

      if (text.charCodeAt(cursor - 1) === 0x2f) {
        if (depth >= XmlScanner.deepest) {
          throw new DecoderError('Packet is too deep')
        }
      } else {
        depth += 1
        if (depth > XmlScanner.deepest) {
          throw new DecoderError('Packet is too deep')
        }
      }

      index = cursor + 1
    }
  }

  /**
   * Root element name read from raw XML frame bytes, or null
   * @param bytes encoded wire frame
   */
  public static rootName(bytes: Uint8Array): string | null {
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

    if (start >= end || bytes[start] !== 0x3c) return null

    const from = start + 1
    let close = from
    while (close < end) {
      const byte = bytes[close] ?? 0
      if (byte === 0x3e || byte === 0x2f || byte <= 0x20) break
      if (byte === 0x3c || byte === 0x21 || byte === 0x3f) return null

      close += 1
    }

    if (close >= end || close === from) return null

    return XmlScanner.runtimeBytes.utf8Slice(bytes, from, close)
  }

  /**
   * Root element name extracted from an offending XML frame, or null
   * @param raw offending frame bytes
   */
  public static invalidName(raw: Uint8Array): string | null {
    const text = XmlScanner.runtimeBytes.utf8Slice(raw, 0, raw.length)
    const match = /^\s*<([A-Za-z_][\w.-]*)(?:[\s/>]|$)/.exec(text)
    return match?.[1] ?? null
  }

  /**
   * Closing bracket index for a canonical opening XML tag, or -1
   * @param bytes backing array
   * @param start opening bracket offset
   * @param end index just past the packet
   */
  public static openTagEnd(
    bytes: Uint8Array,
    start: number,
    end: number,
  ): number {
    let close = start + 1
    while (close < end) {
      const byte = bytes[close] ?? 0
      if (byte === 0x3e) return close > start + 1 ? close : -1
      if (
        byte <= 0x20 ||
        byte === 0x2f ||
        byte === 0x3c ||
        byte === 0x21 ||
        byte === 0x3f
      ) {
        return -1
      }

      close += 1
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
   * Condition that fails if a number does not fit a number field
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
