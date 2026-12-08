import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'

/**
 * A yes or no
 * @class
 */
export class BooleanField extends FieldType<boolean> {
  /**
   * @param rules extra rules on top of its own
   */
  public constructor(rules: readonly Rule<never>[] = []) {
    super('boolean', rules)
  }

  /**
   * One byte of 0 or 1 says it all
   */
  protected limited(): boolean {
    return false
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    return typeof value === 'boolean' ? null : 'Flag is invalid'
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): BooleanField {
    return new BooleanField(rules)
  }
}
