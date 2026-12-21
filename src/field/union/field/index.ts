import { FieldType } from '../../base/index.ts'
import { NestedField } from '../../nested/index.ts'
import type { Rule } from '../../rule/index.ts'
import { TransformField } from '../../transform/index.ts'
import { UnionTag } from '../tag/index.ts'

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
   * Whether every member is a packet
   */
  private readonly packets: boolean

  /**
   * What tells its packets apart, or null
   */
  private tag: UnionTag | null

  /**
   * Whether the tag has been looked for yet
   */
  private sought: boolean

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
    this.packets = flat.every(
      (member: FieldType<unknown>): boolean => member instanceof NestedField,
    )
    this.tag = null
    this.sought = false
  }

  /**
   * Index of the member a value goes out as, or -1
   * @param value what a packet holds
   */
  public pick(value: unknown): number {
    const held = this.holder(value)
    if (held >= 0)
      return this.members[held]?.refusal(value) === null ? held : -1

    const tagged = this.tagged(value)
    for (let index = 0; index < this.members.length; index++) {
      const member = this.members[index]
      if (
        tagged !== null &&
        tagged !== index &&
        member instanceof NestedField
      ) {
        continue
      }

      if (member?.refusal(value) === null) return index
    }

    return -1
  }

  /**
   * Index of the only member a value could be, unchecked if it's a packet, or -1
   * @param value anything
   */
  public candidate(value: unknown): number {
    const held = this.holder(value)
    if (held >= 0) return held
    if (!this.packets) return this.pick(value)

    return this.tagged(value) ?? this.pick(value)
  }

  /**
   * Index of the member whose class made a value, or -1
   * @param value anything
   */
  private holder(value: unknown): number {
    const members = this.members
    for (let index = 0; index < members.length; index++) {
      const member = members[index]
      if (member instanceof NestedField && member.holds(value)) return index
    }

    return -1
  }

  /**
   * Index of the packet a value is tagged as, or null
   * @param value anything
   */
  private tagged(value: unknown): number | null {
    if (typeof value !== 'object' || value === null) return null
    if (!this.sought) {
      this.sought = true
      this.tag = UnionTag.of(this.members)
    }

    return this.tag === null ? null : this.tag.index(value)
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
