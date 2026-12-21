import { DecoderError } from '@netifyjs/netify/errors'

import type { BytesField } from '../../../field/bytes/index.ts'
import type { TreeRead } from '../read/index.ts'
import type { TreeWrite } from '../write/index.ts'

/**
 * Standard base64 encoding and decoding for tree byte fields
 * @class
 */
export class TreeBytes {
  /**
   * Standard base64 encoding alphabet
   */
  private static readonly alphabet: string =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

  /**
   * Lookup table from ASCII code to 6-bit base64 value, or -1
   */
  private static readonly table: Int8Array = TreeBytes.buildTable()

  /**
   * Native Uint8Array.prototype.toBase64 helper, or null
   */
  private static readonly nativeEncode: ((this: Uint8Array) => string) | null =
    typeof (Uint8Array.prototype as { readonly toBase64?: unknown })
      .toBase64 === 'function'
      ? (
          Uint8Array.prototype as {
            readonly toBase64: (this: Uint8Array) => string
          }
        ).toBase64
      : null

  /**
   * Native Uint8Array.fromBase64 helper, or null
   */
  private static readonly nativeDecode: ((text: string) => Uint8Array) | null =
    typeof (Uint8Array as { readonly fromBase64?: unknown }).fromBase64 ===
    'function'
      ? (
          Uint8Array as {
            readonly fromBase64: (text: string) => Uint8Array
          }
        ).fromBase64
      : null

  /**
   * Writes bytes as base64
   * @param value what the field holds
   */
  public static readonly writer: TreeWrite = (value: unknown): string =>
    TreeBytes.encode(value as Uint8Array)

  /**
   * Encodes bytes as standard base64 text
   * @param bytes raw bytes to encode
   */
  public static encode(bytes: Uint8Array): string {
    if (TreeBytes.nativeEncode !== null) {
      return TreeBytes.nativeEncode.call(bytes)
    }

    const length = bytes.length
    if (length === 0) return ''

    const alphabet = TreeBytes.alphabet
    const chunks: string[] = []
    let out = ''
    for (let index = 0; index < length; index += 3) {
      const first = bytes[index] ?? 0
      const hasSecond = index + 1 < length
      const hasThird = index + 2 < length
      const second = hasSecond ? (bytes[index + 1] ?? 0) : 0
      const third = hasThird ? (bytes[index + 2] ?? 0) : 0
      const combined = (first << 16) | (second << 8) | third

      out +=
        (alphabet[(combined >>> 18) & 0x3f] ?? '') +
        (alphabet[(combined >>> 12) & 0x3f] ?? '') +
        (hasSecond ? (alphabet[(combined >>> 6) & 0x3f] ?? '') : '=') +
        (hasThird ? (alphabet[combined & 0x3f] ?? '') : '=')

      if (out.length >= 4096) {
        chunks.push(out)
        out = ''
      }
    }

    if (chunks.length === 0) return out
    if (out.length > 0) chunks.push(out)
    return chunks.join('')
  }

  /**
   * Decodes standard base64 text into bytes
   * @param text base64 string to decode
   */
  public static decode(text: string): Uint8Array {
    if (TreeBytes.nativeDecode !== null) {
      return TreeBytes.nativeDecode(text)
    }

    const length = text.length
    if (length === 0) return new Uint8Array(0)
    if (length % 4 !== 0) throw new SyntaxError('Base64 length is invalid')

    const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0
    const output = new Uint8Array((length / 4) * 3 - padding)
    const table = TreeBytes.table
    const fullEnd = padding > 0 ? length - 4 : length
    let write = 0

    for (let index = 0; index < fullEnd; index += 4) {
      const code0 = text.charCodeAt(index)
      const code1 = text.charCodeAt(index + 1)
      const code2 = text.charCodeAt(index + 2)
      const code3 = text.charCodeAt(index + 3)
      if ((code0 | code1 | code2 | code3) >= 128) {
        throw new SyntaxError('Base64 character is invalid')
      }

      const v0 = table[code0] ?? -1
      const v1 = table[code1] ?? -1
      const v2 = table[code2] ?? -1
      const v3 = table[code3] ?? -1
      if ((v0 | v1 | v2 | v3) < 0) {
        throw new SyntaxError('Base64 character is invalid')
      }

      output[write++] = (v0 << 2) | (v1 >>> 4)
      output[write++] = ((v1 & 0x0f) << 4) | (v2 >>> 2)
      output[write++] = ((v2 & 0x03) << 6) | v3
    }

    if (padding > 0) {
      const code0 = text.charCodeAt(fullEnd)
      const code1 = text.charCodeAt(fullEnd + 1)
      if ((code0 | code1) >= 128) {
        throw new SyntaxError('Base64 character is invalid')
      }

      const v0 = table[code0] ?? -1
      const v1 = table[code1] ?? -1
      if ((v0 | v1) < 0) {
        throw new SyntaxError('Base64 character is invalid')
      }

      output[write++] = (v0 << 2) | (v1 >>> 4)
      if (padding === 1) {
        const code2 = text.charCodeAt(fullEnd + 2)
        if (code2 >= 128) throw new SyntaxError('Base64 character is invalid')

        const v2 = table[code2] ?? -1
        if (v2 < 0) throw new SyntaxError('Base64 character is invalid')

        output[write] = ((v1 & 0x0f) << 4) | (v2 >>> 2)
      }
    }

    return output
  }

  /**
   * Reads base64 text, refusing text too long for the field before decoding it
   * @param field the bytes field
   */
  public static reader(field: BytesField): TreeRead {
    const longest =
      field.max === null
        ? Number.MAX_SAFE_INTEGER
        : 4 * Math.ceil(field.max / 3)

    return (raw: unknown): unknown => {
      if (typeof raw !== 'string') return raw
      if (raw.length > longest) throw new DecoderError('Bytes are too long')

      try {
        return TreeBytes.decode(raw)
      } catch (cause) {
        throw new DecoderError('Bytes are invalid', { cause })
      }
    }
  }

  /**
   * Builds the ASCII lookup table for base64 decoding
   */
  private static buildTable(): Int8Array {
    const table = new Int8Array(128).fill(-1)
    const alphabet = TreeBytes.alphabet
    for (let index = 0; index < alphabet.length; index++) {
      table[alphabet.charCodeAt(index)] = index
    }

    return table
  }
}
