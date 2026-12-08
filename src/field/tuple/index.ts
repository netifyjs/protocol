import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'

/**
 * A fixed run of values, each with its own field
 * @class
 */
export class TupleField<T extends readonly unknown[]> extends FieldType<T> {
  /**
   * Each position's field, in order
   */
  public readonly items: readonly FieldType<unknown>[]

  /**
   * @param items each position's field, in order
   * @param rules extra rules on top of its own
   */
  public constructor(
    items: readonly FieldType<unknown>[],
    rules: readonly Rule<never>[] = [],
  ) {
    super('tuple', rules)

    if (items.length === 0) throw new Error('Tuple is empty')

    this.items = [...items]
  }

  /**
   * Whether a field is a tuple of anything
   * @param field any field
   */
  public static is(
    field: FieldType<unknown>,
  ): field is TupleField<readonly unknown[]> {
    return field instanceof TupleField
  }

  /**
   * Follows whatever its items hold
   */
  protected limited(): boolean {
    return this.items.some((item: FieldType<unknown>): boolean => item.ruled)
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    if (!Array.isArray(value) || value.length !== this.items.length) {
      return 'Tuple is invalid'
    }

    const values = value as unknown[]
    for (let index = 0; index < values.length; index++) {
      const reason = this.items[index]?.refusal(values[index]) ?? null
      if (reason !== null) return reason
    }

    return null
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): TupleField<T> {
    return new TupleField<T>(this.items, rules)
  }
}
