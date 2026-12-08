import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'

/**
 * Bytes in front of a length-prefixed value on binary wires
 */
export type PrefixSize = 1 | 2 | 4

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
    this.prefix = options.prefix ?? 2
    this.options = options
  }

  /**
   * Length limits and patterns need checking on the wire
   */
  protected limited(): boolean {
    return this.min > 0 || this.max !== null || this.pattern !== null
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    if (typeof value !== 'string') return 'Text is invalid'
    if (value.length < this.min) return 'Text is too short'
    if (this.max !== null && value.length > this.max) return 'Text is too long'
    if (this.pattern !== null && !this.pattern.test(value)) {
      return 'Text does not match'
    }

    return null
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

    return null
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
