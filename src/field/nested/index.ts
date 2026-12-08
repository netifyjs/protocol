import type { SchemaType } from '../../schema/index.ts'
import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'

/**
 * Another packet inside this one
 * @class
 */
export class NestedField<P> extends FieldType<P> {
  /**
   * The packet class it holds
   */
  public readonly type: SchemaType<P>

  /**
   * @param type the packet class it holds
   * @param rules extra rules on top of its own
   */
  public constructor(type: SchemaType<P>, rules: readonly Rule<never>[] = []) {
    super('nested', rules)

    this.type = type
  }

  /**
   * Whether a value was built from this packet class
   * @param value anything
   */
  public holds(value: unknown): boolean {
    const prototype: unknown = this.type.prototype
    return (
      typeof value === 'object' &&
      value !== null &&
      Object.getPrototypeOf(value) === prototype
    )
  }

  /**
   * Follows the packet's own fields
   */
  protected limited(): boolean {
    return this.type.schema.ruled
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    return this.type.schema.refusal(value)
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): NestedField<P> {
    return new NestedField<P>(this.type, rules)
  }
}
