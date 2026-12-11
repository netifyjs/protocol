import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'

/**
 * A field that can be null, and left out on text wires
 * @class
 */
export class OptionalField<T> extends FieldType<T | null> {
  /**
   * What it holds otherwise
   */
  public readonly inner: FieldType<T>

  /**
   * @param inner what it holds otherwise
   * @param rules extra rules on top of its own
   */
  public constructor(inner: FieldType<T>, rules: readonly Rule<never>[] = []) {
    super('optional', rules)

    this.inner = inner
  }

  /**
   * Follows whatever it holds
   */
  protected limited(): boolean {
    return this.inner.ruled
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    return value === null ? null : this.inner.refusal(value)
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): OptionalField<T> {
    return new OptionalField<T>(this.inner, rules)
  }
}

FieldType.registerWrappers({
  /**
   * Wraps a field in OptionalField
   * @param inner underlying field
   */
  optional: <T>(inner: FieldType<T>): OptionalField<T> =>
    new OptionalField<T>(inner),
})
