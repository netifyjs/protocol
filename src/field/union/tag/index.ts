import type { SchemaEntry } from '../../../schema/index.ts'
import type { FieldType } from '../../base/index.ts'
import { LiteralField } from '../../literal/index.ts'
import { NestedField } from '../../nested/index.ts'

/**
 * A literal every packet in a union has, each with its own value
 * @class
 */
export class UnionTag {
  /**
   * Name of the literal field
   */
  private readonly key: string

  /**
   * Union members by the literal's value
   */
  private readonly indexes: ReadonlyMap<unknown, number>

  /**
   * @param key name of the literal field
   * @param indexes union members by the literal's value
   */
  private constructor(key: string, indexes: ReadonlyMap<unknown, number>) {
    this.key = key
    this.indexes = indexes
  }

  /**
   * Finds the literal that tells a union's packets apart, or null
   * @param members what a union can be
   */
  public static of(members: readonly FieldType<unknown>[]): UnionTag | null {
    const nested = members.filter(
      (member: FieldType<unknown>): member is NestedField<unknown> =>
        member instanceof NestedField,
    )

    for (const entry of nested[0]?.type.schema.entries ?? []) {
      if (!(entry.field instanceof LiteralField)) continue

      const indexes = new Map<unknown, number>()
      for (const member of nested) {
        const field = member.type.schema.entries.find(
          (each: SchemaEntry): boolean => each.name === entry.name,
        )?.field
        if (!(field instanceof LiteralField)) break

        indexes.set(field.value, members.indexOf(member))
      }

      if (indexes.size === nested.length) {
        return new UnionTag(entry.name, indexes)
      }
    }

    return null
  }

  /**
   * Index of the packet an object is tagged as, or -1
   * @param value any object
   */
  public index(value: object): number {
    const tag = (value as Readonly<Record<string, unknown>>)[this.key]
    return this.indexes.get(tag) ?? -1
  }
}
