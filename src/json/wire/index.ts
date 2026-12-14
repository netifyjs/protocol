import type { RuntimeBytes } from '@netifyjs/netify'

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
   */
  public static emitWriteUint(value: string, tag: string): string[] {
    return [
      `if (${value} < 10) { target[at++] = 48 + ${value} }`,
      `else if (${value} < 100) { const q${tag} = (${value} / 10) | 0; target[at++] = 48 + q${tag}; target[at++] = 48 + (${value} - q${tag} * 10) }`,
      `else if (${value} < 1000) { const q${tag} = (${value} / 100) | 0; const r${tag} = ${value} - q${tag} * 100; const t${tag} = (r${tag} / 10) | 0; target[at++] = 48 + q${tag}; target[at++] = 48 + t${tag}; target[at++] = 48 + (r${tag} - t${tag} * 10) }`,
      `else { let n${tag} = ${value}; const s${tag} = at; while (n${tag} >= 10) { const q${tag} = Math.floor(n${tag} / 10); target[at++] = 48 + (n${tag} - q${tag} * 10); n${tag} = q${tag} } target[at++] = 48 + n${tag}; let lo${tag} = s${tag}; let hi${tag} = at - 1; while (lo${tag} < hi${tag}) { const tmp${tag} = target[lo${tag}]; target[lo${tag}++] = target[hi${tag}]; target[hi${tag}--] = tmp${tag} } }`,
    ]
  }
}
