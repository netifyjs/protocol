import { FieldType } from '../base/type/index.ts'
import type { Rule } from '../rule/type/index.ts'

/**
 * Kinds of field that hold a JavaScript number
 */
export type NumberKind =
  | 'int8'
  | 'uint8'
  | 'int16'
  | 'uint16'
  | 'int32'
  | 'uint32'
  | 'float32'
  | 'float64'
  | 'varint'
  | 'varuint'

/**
 * Limits on a number field
 */
export type NumberOptions = {
  /**
   * Smallest value allowed
   */
  readonly min?: number

  /**
   * Largest value allowed
   */
  readonly max?: number
}

/**
 * A number of some width, whole or floating
 * @class
 */
export class NumberField extends FieldType<number> {
  /**
   * Width and sort of number
   */
  declare public readonly kind: NumberKind

  /**
   * What each kind can hold at most
   */
  private static readonly widths: Readonly<
    Record<NumberKind, readonly [number, number]>
  > = {
    int8: [-128, 127],
    uint8: [0, 255],
    int16: [-32768, 32767],
    uint16: [0, 65535],
    int32: [-2147483648, 2147483647],
    uint32: [0, 4294967295],
    float32: [-3.4028234663852886e38, 3.4028234663852886e38],
    float64: [-Number.MAX_VALUE, Number.MAX_VALUE],
    varint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
    varuint: [0, Number.MAX_SAFE_INTEGER],
  }

  /**
   * Smallest value allowed
   */
  public readonly min: number

  /**
   * Largest value allowed
   */
  public readonly max: number

  /**
   * Whether it only takes whole numbers
   */
  public readonly whole: boolean

  /**
   * Whether the limits are tighter than the width
   */
  public readonly narrowed: boolean

  /**
   * Limits as they were asked for
   */
  private readonly options: NumberOptions

  /**
   * @param kind width and sort of number
   * @param options limits on the value
   * @param rules extra rules on top of its own
   */
  public constructor(
    kind: NumberKind,
    options: NumberOptions,
    rules: readonly Rule<never>[] = [],
  ) {
    super(kind, rules)

    const [low, high] = NumberField.widths[kind]
    const reason = NumberField.limits(low, high, options)
    if (reason !== null) throw new Error(reason)

    this.min = options.min ?? low
    this.max = options.max ?? high
    this.whole = kind !== 'float32' && kind !== 'float64'
    this.narrowed = this.min !== low || this.max !== high
    this.options = options
  }

  /**
   * Floats always get checked, since the wire can carry NaN and infinity
   */
  protected limited(): boolean {
    return this.narrowed || !this.whole
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    if (typeof value !== 'number') return 'Number is invalid'
    if (this.whole ? !Number.isInteger(value) : !Number.isFinite(value)) {
      return this.whole ? 'Number is not whole' : 'Number is not finite'
    }

    if (value < this.min || value > this.max) return 'Number is out of range'
    return null
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): NumberField {
    return new NumberField(this.kind, this.options, rules)
  }

  /**
   * Why some limits can't be used, or null
   * @param low smallest the width holds
   * @param high largest the width holds
   * @param options limits asked for
   */
  private static limits(
    low: number,
    high: number,
    options: NumberOptions,
  ): string | null {
    const min = options.min ?? low
    const max = options.max ?? high
    if (Number.isNaN(min) || Number.isNaN(max)) return 'Limit is invalid'
    if (min < low || max > high || min > max) return 'Limit is out of range'

    return null
  }
}
