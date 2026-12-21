import { type FieldKind, FieldType } from '../base/type/index.ts'
import type { Rule } from '../rule/type/index.ts'
import type { PrefixSize } from '../text/prefix/index.ts'

/**
 * Limits on a set
 */
export type SetOptions = {
  /**
   * Fewest items allowed
   */
  readonly min?: number

  /**
   * Most items allowed
   */
  readonly max?: number

  /**
   * Bytes in its count on binary wires, 2 by default
   */
  readonly prefix?: PrefixSize
}

/**
 * A deduplicated collection of values of one field, held in a Set
 * @class
 */
export class SetField<T> extends FieldType<ReadonlySet<T>> {
  /**
   * Scalar item kinds with value equality in JavaScript Set
   */
  private static readonly supported: ReadonlySet<FieldKind> =
    new Set<FieldKind>([
      'int8',
      'uint8',
      'int16',
      'uint16',
      'int32',
      'uint32',
      'float32',
      'float64',
      'quantized',
      'varint',
      'varuint',
      'int64',
      'uint64',
      'boolean',
      'string',
      'uuid',
      'choice',
      'literal',
    ])

  /**
   * What every item is
   */
  public readonly item: FieldType<T>

  /**
   * Fewest items allowed
   */
  public readonly min: number

  /**
   * Most items allowed, or null
   */
  public readonly max: number | null

  /**
   * Bytes in its count on binary wires
   */
  public readonly prefix: PrefixSize

  /**
   * Limits as they were asked for
   */
  private readonly options: SetOptions

  /**
   * @param item what every item is
   * @param options count limits and prefix
   * @param rules extra rules on top of its own
   */
  public constructor(
    item: FieldType<T>,
    options: SetOptions = {},
    rules: readonly Rule<never>[] = [],
  ) {
    super('set', rules)

    if (!SetField.supported.has(item.kind)) {
      throw new Error('Set item is not supported')
    }

    const min = options.min ?? 0
    const max = options.max ?? Number.MAX_SAFE_INTEGER
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0) {
      throw new Error('Limit is invalid')
    }

    if (min > max) throw new Error('Limit is out of range')
    if (![1, 2, 4].includes(options.prefix ?? 2)) {
      throw new Error('Prefix is invalid')
    }

    this.item = item
    this.min = min
    this.max = options.max ?? null
    this.prefix = options.prefix ?? 2
    this.options = options
  }

  /**
   * Count limits or ruled items need checking on the wire
   */
  protected limited(): boolean {
    return this.min > 0 || this.max !== null || this.item.ruled
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    if (!(value instanceof Set)) return 'Set is invalid'
    if (value.size < this.min) return 'Set is too short'
    if (this.max !== null && value.size > this.max) return 'Set is too long'

    for (const item of value as ReadonlySet<unknown>) {
      const reason = this.item.refusal(item)
      if (reason !== null) return reason
    }

    return null
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): SetField<T> {
    return new SetField<T>(this.item, this.options, rules)
  }
}
