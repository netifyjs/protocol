import { FieldType } from '../base/type/index.ts'
import type { Rule } from '../rule/type/index.ts'

/**
 * Limits on a 64 bit field
 */
export type BigIntOptions = {
  /**
   * Smallest value allowed
   */
  readonly min?: bigint

  /**
   * Largest value allowed
   */
  readonly max?: bigint
}

/**
 * A 64 bit whole number held as a bigint
 * @class
 */
export class BigIntField extends FieldType<bigint> {
  /**
   * Smallest value allowed
   */
  public readonly min: bigint

  /**
   * Largest value allowed
   */
  public readonly max: bigint

  /**
   * Whether the limits are tighter than the width
   */
  private readonly narrowed: boolean

  /**
   * Limits as they were asked for
   */
  private readonly options: BigIntOptions

  /**
   * @param signed whether it goes below zero
   * @param options limits on the value
   * @param rules extra rules on top of its own
   */
  public constructor(
    signed: boolean,
    options: BigIntOptions,
    rules: readonly Rule<never>[] = [],
  ) {
    super(signed ? 'int64' : 'uint64', rules)

    const low = signed ? -(2n ** 63n) : 0n
    const high = signed ? 2n ** 63n - 1n : 2n ** 64n - 1n
    const min = options.min ?? low
    const max = options.max ?? high
    if (min < low || max > high || min > max) {
      throw new Error('Limit is out of range')
    }

    this.min = min
    this.max = max
    this.narrowed = min !== low || max !== high
    this.options = options
  }

  /**
   * Narrowed limits need checking on the wire
   */
  protected limited(): boolean {
    return this.narrowed
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    if (typeof value !== 'bigint') return 'Number is invalid'
    if (value < this.min || value > this.max) return 'Number is out of range'

    return null
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): BigIntField {
    return new BigIntField(this.kind === 'int64', this.options, rules)
  }
}
