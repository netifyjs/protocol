import { FieldType } from '../../base/type/index.ts'
import type { Rule } from '../../rule/type/index.ts'
import type { CustomOptions } from '../options/index.ts'

/**
 * A field you read and write yourself
 * @class
 */
export class CustomField<T> extends FieldType<T> {
  /**
   * How it's read, written and checked
   */
  public readonly options: CustomOptions<T>

  /**
   * @param options how it's read, written and checked
   * @param rules extra rules on top of its own
   */
  public constructor(
    options: CustomOptions<T>,
    rules: readonly Rule<never>[] = [],
  ) {
    super('custom', rules)

    this.options = options
  }

  /**
   * Your checks always run
   */
  protected limited(): boolean {
    return true
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    return this.options.refusal(value)
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): CustomField<T> {
    return new CustomField<T>(this.options, rules)
  }
}
