import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'

/**
 * Values a literal can be
 */
export type LiteralValue = string | number | boolean

/**
 * One exact value, sent as nothing on binary wires
 * @class
 */
export class LiteralField<T extends LiteralValue> extends FieldType<T> {
  /**
   * The only value allowed
   */
  public readonly value: T

  /**
   * @param value the only value allowed
   * @param rules extra rules on top of its own
   */
  public constructor(value: T, rules: readonly Rule<never>[] = []) {
    super('literal', rules)

    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error('Literal is invalid')
    }

    this.value = value
  }

  /**
   * Binary wires never carry it
   */
  protected limited(): boolean {
    return false
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    return value === this.value ? null : 'Value is unexpected'
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): LiteralField<T> {
    return new LiteralField<T>(this.value, rules)
  }
}
