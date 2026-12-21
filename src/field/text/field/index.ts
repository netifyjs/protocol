import { FieldType } from '../../base/index.ts'
import type { Rule } from '../../rule/index.ts'
import { TextChars } from '../chars/index.ts'
import type { TextFormat } from '../format/index.ts'
import { TextMatcher } from '../matcher/index.ts'
import type { PrefixSize } from '../prefix/index.ts'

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
   * Checks character, format and pattern guards on a string, or null
   * @param value string already checked for length
   */
  public checkContent(value: string): string | null {
    if (this.ascii && !TextChars.isAscii(value)) {
      return 'Text is not ASCII'
    }

    if (this.noControl && !TextChars.hasNoControl(value)) {
      return 'Text contains control characters'
    }

    if (this.format !== null && !TextMatcher.matches(value, this.format)) {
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
    if (options.format !== undefined && !TextMatcher.has(options.format)) {
      return 'Format is invalid'
    }

    return null
  }

  /**
   * A copy of a pattern that has to match the whole text, without shared state
   * @param pattern shape asked for
   */
  private static anchored(pattern: RegExp): RegExp {
    const flags = pattern.flags.replace(/[gym]/g, '')
    return new RegExp(`^(?:${pattern.source})$`, flags)
  }
}
