import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'
import { UuidField } from '../uuid/index.ts'

/**
 * Bytes in front of a length-prefixed value on binary wires
 */
export type PrefixSize = 1 | 2 | 4

/**
 * Built-in linear-time string format checks
 */
export type TextFormat =
  'uuid' | 'email' | 'url' | 'ip' | 'hex' | 'alphanumeric'

/**
 * Limits on a text field
 */
export type TextOptions = {
  /**
   * Fewest characters allowed
   */
  readonly min?: number

  /**
   * Most characters allowed
   */
  readonly max?: number

  /**
   * Shape the whole text has to match
   */
  readonly pattern?: RegExp

  /**
   * Built-in linear-time format check
   */
  readonly format?: TextFormat

  /**
   * Restricts text to ASCII code points
   */
  readonly ascii?: boolean

  /**
   * Rejects C0, DEL and C1 control characters
   */
  readonly noControl?: boolean

  /**
   * Bytes in its length on binary wires, 2 by default
   */
  readonly prefix?: PrefixSize
}

/**
 * UTF-8 text
 * @class
 */
export class TextField extends FieldType<string> {
  /**
   * Built-in format names accepted by TextOptions.format
   */
  private static readonly formats: ReadonlySet<string> = new Set<string>([
    'uuid',
    'email',
    'url',
    'ip',
    'hex',
    'alphanumeric',
  ])

  /**
   * Fewest characters allowed
   */
  public readonly min: number

  /**
   * Most characters allowed, or null
   */
  public readonly max: number | null

  /**
   * Shape the whole text has to match, or null
   */
  public readonly pattern: RegExp | null

  /**
   * Built-in linear-time format guard, or null
   */
  public readonly format: TextFormat | null

  /**
   * Whether text is restricted to ASCII characters
   */
  public readonly ascii: boolean

  /**
   * Whether control characters are rejected
   */
  public readonly noControl: boolean

  /**
   * Bytes in its length on binary wires
   */
  public readonly prefix: PrefixSize

  /**
   * Limits as they were asked for
   */
  private readonly options: TextOptions

  /**
   * @param options limits on the text
   * @param rules extra rules on top of its own
   */
  public constructor(options: TextOptions, rules: readonly Rule<never>[] = []) {
    super('string', rules)

    const reason = TextField.limits(options)
    if (reason !== null) throw new Error(reason)

    this.min = options.min ?? 0
    this.max = options.max ?? null
    this.pattern =
      options.pattern === undefined ? null : TextField.anchored(options.pattern)
    this.format = options.format ?? null
    this.ascii = options.ascii === true
    this.noControl = options.noControl === true
    this.prefix = options.prefix ?? 2
    this.options = options
  }

  /**
   * Whether any character or format check runs past length limits
   */
  public get hasContentCheck(): boolean {
    return (
      this.ascii ||
      this.noControl ||
      this.format !== null ||
      this.pattern !== null
    )
  }

  /**
   * Checks character, format and pattern guards on a string, returning a reason or null
   * @param value string already checked for length
   */
  public checkContent(value: string): string | null {
    if (this.ascii && !TextField.isAscii(value)) {
      return 'Text is not ASCII'
    }

    if (this.noControl && !TextField.hasNoControl(value)) {
      return 'Text contains control characters'
    }

    if (this.format !== null && !TextField.matchesFormat(value, this.format)) {
      return 'Text does not match'
    }

    if (this.pattern !== null && !this.pattern.test(value)) {
      return 'Text does not match'
    }

    return null
  }

  /**
   * Length limits, character guards, formats and patterns need checking on the wire
   */
  protected limited(): boolean {
    return (
      this.min > 0 ||
      this.max !== null ||
      this.ascii ||
      this.noControl ||
      this.format !== null ||
      this.pattern !== null
    )
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    if (typeof value !== 'string') return 'Text is invalid'
    if (value.length < this.min) return 'Text is too short'
    if (this.max !== null && value.length > this.max) return 'Text is too long'

    return this.checkContent(value)
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): TextField {
    return new TextField(this.options, rules)
  }

  /**
   * Why some limits can't be used, or null
   * @param options limits asked for
   */
  private static limits(options: TextOptions): string | null {
    const min = options.min ?? 0
    const max = options.max ?? Number.MAX_SAFE_INTEGER
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0) {
      return 'Limit is invalid'
    }

    if (min > max) return 'Limit is out of range'
    if (![1, 2, 4].includes(options.prefix ?? 2)) return 'Prefix is invalid'
    if (
      options.format !== undefined &&
      !TextField.formats.has(options.format)
    ) {
      return 'Format is invalid'
    }

    return null
  }

  /**
   * Whether every code unit is ASCII
   * @param value candidate string
   */
  private static isAscii(value: string): boolean {
    for (let index = 0; index < value.length; index++) {
      if (value.charCodeAt(index) > 0x7f) return false
    }

    return true
  }

  /**
   * Whether no C0, DEL or C1 control character appears in value
   * @param value candidate string
   */
  private static hasNoControl(value: string): boolean {
    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index)
      if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
        return false
      }
    }

    return true
  }

  /**
   * Runs one built-in linear-time format check
   * @param value candidate string
   * @param format format name
   */
  private static matchesFormat(value: string, format: TextFormat): boolean {
    switch (format) {
      case 'uuid':
        return UuidField.isValid(value)
      case 'hex':
        return TextField.isHex(value)
      case 'alphanumeric':
        return TextField.isAlphanumeric(value)
      case 'email':
        return TextField.isEmail(value)
      case 'url':
        return TextField.isUrl(value)
      case 'ip':
        return TextField.isIpv4(value) || TextField.isIpv6(value)
    }
  }

  /**
   * Whether a non-empty string holds only ASCII hex digits
   * @param value candidate string
   */
  private static isHex(value: string): boolean {
    if (value.length === 0) return false

    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index)
      const digit = code >= 48 && code <= 57
      const upper = code >= 65 && code <= 70
      const lower = code >= 97 && code <= 102
      if (!digit && !upper && !lower) return false
    }

    return true
  }

  /**
   * Whether a non-empty string holds only ASCII letters and digits
   * @param value candidate string
   */
  private static isAlphanumeric(value: string): boolean {
    if (value.length === 0) return false

    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index)
      const digit = code >= 48 && code <= 57
      const upper = code >= 65 && code <= 90
      const lower = code >= 97 && code <= 122
      if (!digit && !upper && !lower) return false
    }

    return true
  }

  /**
   * Linear-time email validation without regex backtracking
   * @param value candidate string
   */
  private static isEmail(value: string): boolean {
    if (value.length < 3 || value.length > 254) return false

    const at = value.indexOf('@')
    if (at <= 0 || at > 64 || at !== value.lastIndexOf('@')) return false

    const domainStart = at + 1
    const domainLength = value.length - domainStart
    if (domainLength < 3 || domainLength > 253) return false

    if (value.charCodeAt(0) === 0x2e || value.charCodeAt(at - 1) === 0x2e) {
      return false
    }

    let previousDot = false
    for (let index = 0; index < at; index++) {
      const code = value.charCodeAt(index)
      if (code === 0x2e) {
        if (previousDot) return false
        previousDot = true
        continue
      }

      previousDot = false
      if (!TextField.isLocalEmailChar(code)) return false
    }

    let labelLength = 0
    let labels = 1
    let lastCode = 0
    for (let index = domainStart; index < value.length; index++) {
      const code = value.charCodeAt(index)
      if (code === 0x2e) {
        if (labelLength === 0 || lastCode === 0x2d) return false
        labelLength = 0
        labels += 1
        lastCode = code
        continue
      }

      if (labelLength === 0 && code === 0x2d) return false
      if (!TextField.isDomainChar(code)) return false

      labelLength += 1
      if (labelLength > 63) return false
      lastCode = code
    }

    return labels >= 2 && labelLength >= 2 && lastCode !== 0x2d
  }

  /**
   * Whether an ASCII code is valid in an unquoted email local part
   * @param code UTF-16 code unit
   */
  private static isLocalEmailChar(code: number): boolean {
    if (
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122)
    ) {
      return true
    }

    return (
      code === 0x21 ||
      (code >= 0x23 && code <= 0x27) ||
      code === 0x2a ||
      code === 0x2b ||
      code === 0x2d ||
      code === 0x2f ||
      code === 0x3d ||
      code === 0x3f ||
      (code >= 0x5e && code <= 0x60) ||
      (code >= 0x7b && code <= 0x7e)
    )
  }

  /**
   * Whether an ASCII code is valid in a DNS hostname label
   * @param code UTF-16 code unit
   */
  private static isDomainChar(code: number): boolean {
    return (
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      code === 0x2d
    )
  }

  /**
   * Linear-time HTTP or HTTPS URL validation
   * @param value candidate string
   */
  private static isUrl(value: string): boolean {
    if (value.length < 10) return false
    if (!value.startsWith('http://') && !value.startsWith('https://')) {
      return false
    }

    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index)
      if (code <= 0x20 || code === 0x7f) return false
    }

    return URL.canParse(value)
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
        leftText.length === 0 ? 0 : TextField.countIpv6Groups(leftText, false)
      const right =
        rightText.length === 0 ? 0 : TextField.countIpv6Groups(rightText, true)
      if (left < 0 || right < 0) return false

      return left + right < 8
    }

    return TextField.countIpv6Groups(value, true) === 8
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
        if (!allowIpv4 || next !== -1 || !TextField.isIpv4(segment)) return -1
        groups += 2
        return groups
      }

      if (
        segment.length === 0 ||
        segment.length > 4 ||
        !TextField.isHex(segment)
      ) {
        return -1
      }

      groups += 1
      if (next === -1) break
      cursor = next + 1
    }

    return groups
  }

  /**
   * A copy of a pattern that has to match the whole text, without shared state
   * @param pattern the shape asked for
   */
  private static anchored(pattern: RegExp): RegExp {
    const flags = pattern.flags.replace(/[gym]/g, '')
    return new RegExp(`^(?:${pattern.source})$`, flags)
  }
}
