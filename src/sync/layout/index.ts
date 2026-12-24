import { FieldEquality } from '../../delta/equal/index.ts'
import type { FieldEqual } from '../../delta/comparator/index.ts'
import type { FieldType } from '../../field/base/index.ts'
import { type Fields, Schema, type SchemaEntry } from '../../schema/index.ts'

/**
 * One field of an entity
 */
export type EntitySlot = {
  /**
   * Property it's read through
   */
  readonly name: string

  /**
   * Checks its values
   */
  readonly field: FieldType<unknown>

  /**
   * Whether two values look the same on the wire
   */
  readonly equal: FieldEqual
}

/**
 * Fields of an entity class
 * @class
 */
export class EntityLayout {
  /**
   * Most fields one entity can have
   */
  private static readonly maxFields: number = 32

  /**
   * Names entities already use
   */
  private static readonly reserved: ReadonlySet<string> =
    /* @__PURE__ */ new Set<string>(['id', 'sync', 'toJSON'])

  /**
   * Fields as a schema
   */
  public readonly schema: Schema

  /**
   * Fields in wire order
   */
  public readonly slots: readonly EntitySlot[]

  /**
   * @param schema fields as a schema
   * @param slots fields in wire order
   */
  private constructor(schema: Schema, slots: readonly EntitySlot[]) {
    this.schema = schema
    this.slots = slots
  }

  /**
   * Lays an entity's fields out
   * @param fields each field by name
   */
  public static of(fields: Fields): EntityLayout {
    const schema = Schema.of(fields)
    const reason = EntityLayout.refusal(schema.entries)
    if (reason !== null) throw new Error(reason)

    const seen = new Map<unknown, FieldEqual>()
    const slots = schema.entries.map((entry: SchemaEntry): EntitySlot => ({
      name: entry.name,
      field: entry.field,
      equal: FieldEquality.of(entry.field, seen),
    }))

    return new EntityLayout(schema, slots)
  }

  /**
   * Checks values and puts them in wire order
   * @param input each field's value by name
   */
  public fill(input: Readonly<Record<string, unknown>>): unknown[] {
    const values: Record<string, unknown> = {}
    this.schema.fill(values, input)

    const reason = this.schema.refusal(values)
    if (reason !== null) throw new Error(reason)

    return this.slots.map((slot: EntitySlot): unknown => values[slot.name])
  }

  /**
   * What's wrong with the fields, or null
   * @param entries fields in wire order
   */
  private static refusal(entries: readonly SchemaEntry[]): string | null {
    if (entries.length === 0) return 'Entity has no fields'
    if (entries.length > EntityLayout.maxFields) {
      return 'Entity has too many fields'
    }

    return entries.some((entry: SchemaEntry): boolean =>
      EntityLayout.reserved.has(entry.name),
    )
      ? 'Field name is reserved'
      : null
  }
}
