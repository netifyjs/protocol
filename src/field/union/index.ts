import { FieldType } from '../base/index.ts'
import { NestedField } from '../nested/index.ts'
import type { Rule } from '../rule/index.ts'
import { TransformField } from '../transform/index.ts'

/**
 * One of several fields, sent with its index on binary wires
 * @class
 */
export class UnionField<T> extends FieldType<T> {
  /**
   * Every field it can be, in wire order
   */
  public readonly members: readonly FieldType<unknown>[]

  /**
   * @param members every field it can be, in wire order
   * @param rules extra rules on top of its own
   */
  public constructor(
    members: readonly FieldType<unknown>[],
    rules: readonly Rule<never>[] = [],
  ) {
    super('union', rules)

    const flat = members.flatMap(
      (member: FieldType<unknown>): readonly FieldType<unknown>[] => {
        if (!(member instanceof UnionField)) return [member]
        if (member.rules.length === 0) return member.members

        return member.members.map(
          (each: FieldType<unknown>): FieldType<unknown> => {
            let checked = each
            for (const rule of member.rules) {
              checked = checked.check(rule as Rule<unknown>)
            }

            return checked
          },
        )
      },
    )

    const reason = UnionField.limits(flat)
    if (reason !== null) throw new Error(reason)

    this.members = flat
  }

  /**
   * Index of the member a value goes out as, or -1
   * @param value what a packet holds
   */
  public pick(value: unknown): number {
    const members = this.members

    for (let index = 0; index < members.length; index++) {
      const member = members[index]
      if (member instanceof NestedField && member.holds(value)) {
        return member.refusal(value) === null ? index : -1
      }
    }

    for (let index = 0; index < members.length; index++) {
      if (members[index]?.refusal(value) === null) return index
    }

    return -1
  }

  /**
   * Each member checks itself as it's read
   */
  protected limited(): boolean {
    return this.members.some(
      (member: FieldType<unknown>): boolean => member.ruled,
    )
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    return this.pick(value) === -1 ? 'Value matches no member' : null
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): UnionField<T> {
    return new UnionField<T>(this.members, rules)
  }

  /**
   * Why some members can't be used together, or null
   * @param members every member after flattening
   */
  private static limits(members: readonly FieldType<unknown>[]): string | null {
    if (members.length < 2 || members.length > 256) return 'Union is invalid'

    for (const member of members) {
      const kind = TransformField.wire(member).kind
      if (kind === 'optional') return 'Union member is optional'
      if (kind === 'default') return 'Union member has a default'
      if (kind === 'json') return 'Union member is free-form'
    }

    return null
  }
}
