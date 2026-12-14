import { TextChars } from '../chars/index.ts'

/**
 * Linear-time IPv4 and IPv6 address validation
 * @class
 */
export class AddressCheck {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Whether a string is a valid IPv4 or IPv6 address
   * @param value candidate string
   */
  public static isValid(value: string): boolean {
    return AddressCheck.isIpv4(value) || AddressCheck.isIpv6(value)
  }

  /**
   * Linear-time IPv4 address check without leading zeros
   * @param value candidate string
   */
  private static isIpv4(value: string): boolean {
    if (value.length < 7 || value.length > 15) return false

    let octets = 0
    let cursor = 0
    while (cursor < value.length) {
      if (octets === 4) return false

      const start = cursor
      let octet = 0
      while (cursor < value.length && value.charCodeAt(cursor) !== 0x2e) {
        const digit = value.charCodeAt(cursor) - 48
        if (digit < 0 || digit > 9) return false

        octet = octet * 10 + digit
        if (octet > 255) return false
        cursor += 1
      }

      const digits = cursor - start
      if (digits === 0 || (digits > 1 && value.charCodeAt(start) === 48)) {
        return false
      }

      octets += 1
      if (cursor < value.length) {
        cursor += 1
        if (cursor === value.length) return false
      }
    }

    return octets === 4
  }

  /**
   * Linear-time IPv6 address check supporting zero compression
   * @param value candidate string
   */
  private static isIpv6(value: string): boolean {
    if (value.length < 2 || value.length > 45 || !value.includes(':')) {
      return false
    }

    const compressed = value.indexOf('::')
    if (compressed !== -1) {
      if (value.includes('::', compressed + 2)) return false

      const leftText = value.slice(0, compressed)
      const rightText = value.slice(compressed + 2)
      const left =
        leftText.length === 0
          ? 0
          : AddressCheck.countIpv6Groups(leftText, false)
      const right =
        rightText.length === 0
          ? 0
          : AddressCheck.countIpv6Groups(rightText, true)
      if (left < 0 || right < 0) return false

      return left + right < 8
    }

    return AddressCheck.countIpv6Groups(value, true) === 8
  }

  /**
   * Counts valid colon-separated IPv6 groups in a slice, or -1 if invalid
   * @param slice portion before or after zero compression
   * @param allowIpv4 whether a trailing IPv4 suffix is permitted
   */
  private static countIpv6Groups(slice: string, allowIpv4: boolean): number {
    let groups = 0
    let cursor = 0
    while (cursor <= slice.length) {
      const next = slice.indexOf(':', cursor)
      const end = next === -1 ? slice.length : next
      const segment = slice.slice(cursor, end)
      if (segment.includes('.')) {
        if (!allowIpv4 || next !== -1 || !AddressCheck.isIpv4(segment)) {
          return -1
        }

        groups += 2
        return groups
      }

      if (
        segment.length === 0 ||
        segment.length > 4 ||
        !TextChars.isHex(segment)
      ) {
        return -1
      }

      groups += 1
      if (next === -1) break
      cursor = next + 1
    }

    return groups
  }
}
