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
   * Condition that fails if a number does not fit a number field
   * @param field the number field
   * @param value local variable holding the number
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
