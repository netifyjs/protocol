import { FieldType } from '../base/type/index.ts'
import type { Rule } from '../rule/type/index.ts'

/**
 * Limits on a date field
 */
export type DateOptions = {
  /**
   * Earliest date allowed
   */
  readonly min?: Date

  /**
   * Latest date allowed
   */
  readonly max?: Date
}

/**
 * A UTC timestamp stored as 8 byte epoch milliseconds on binary wires and ISO 8601 on text wires
 * @class
 */
export class DateField extends FieldType<Date> {
  /**
   * Earliest valid JavaScript Date timestamp in ms
   */
  public static readonly minEpochMs: number = -8_640_000_000_000_000

  /**
   * Latest valid JavaScript Date timestamp in ms
   */
  public static readonly maxEpochMs: number = 8_640_000_000_000_000

  /**
   * Strict ISO 8601 UTC timestamp format
   */
  private static readonly isoPattern: RegExp =
    /^(?:\d{4}|[+-]\d{6})-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/

  /**
   * Earliest allowed epoch ms
   */
  public readonly minMs: number

  /**
   * Latest allowed epoch ms
   */
  public readonly maxMs: number

  /**
   * Earliest allowed Date, or null
   */
  public readonly min: Date | null

  /**
   * Latest allowed Date, or null
   */
  public readonly max: Date | null

  /**
   * Limits as they were asked for
   */
  private readonly options: DateOptions

  /**
   * @param options earliest and latest bounds
   * @param rules extra rules on top of its own
   */
  public constructor(
    options: DateOptions = {},
    rules: readonly Rule<never>[] = [],
  ) {
    super('date', rules)

    const min = options.min ?? null
    const max = options.max ?? null
    if (
      min !== null &&
      (!(min instanceof Date) || !Number.isFinite(min.getTime()))
    ) {
      throw new Error('Limit is invalid')
    }

    if (
      max !== null &&
      (!(max instanceof Date) || !Number.isFinite(max.getTime()))
    ) {
      throw new Error('Limit is invalid')
    }

    const minMs = min === null ? DateField.minEpochMs : min.getTime()
    const maxMs = max === null ? DateField.maxEpochMs : max.getTime()
    if (minMs > maxMs) throw new Error('Limit is out of range')

    this.min = min
    this.max = max
    this.minMs = minMs
    this.maxMs = maxMs
    this.options = options
  }

  /**
   * Parses a strict ISO 8601 UTC timestamp string into a Date, or null
   * @param text candidate timestamp string
   */
  public static parseIso(text: string): Date | null {
    if (
      text.length < 20 ||
      text.length > 27 ||
      !DateField.isoPattern.test(text)
    ) {
      return null
    }

    const ms = Date.parse(text)
    if (!Number.isFinite(ms)) return null

    const date = new Date(ms)
    const dash = text.indexOf('-', 1)
    const month = Number(text.slice(dash + 1, dash + 3))
    const day = Number(text.slice(dash + 4, dash + 6))
    if (date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) {
      return null
    }

    return date
  }

  /**
   * Timestamps always check valid range on the wire
   */
  protected limited(): boolean {
    return true
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    if (!(value instanceof Date)) return 'Date is invalid'

    const ms = value.getTime()
    if (!Number.isFinite(ms)) return 'Date is invalid'
    if (ms < this.minMs || ms > this.maxMs) return 'Date is out of range'

    return null
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): DateField {
    return new DateField(this.options, rules)
  }
}
