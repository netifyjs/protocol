import type { SchemaEntry, SchemaType } from '../../schema/index.ts'
import type { FieldType } from '../base/index.ts'
import {
  type DiscriminatedEntry,
  DiscriminatedField,
} from '../discriminated/index.ts'
import type { FallbackField } from '../fallback/index.ts'
import { type FamilyTable, FieldFamily } from '../family/index.ts'
import type { ListField } from '../list/index.ts'
import type { MapField } from '../map/index.ts'
import { NestedField } from '../nested/index.ts'
import type { OptionalField } from '../optional/index.ts'
import type { SetField } from '../set/index.ts'
import type { TransformField } from '../transform/index.ts'
import type { TupleField } from '../tuple/index.ts'
import type { UnionField } from '../union/index.ts'

/**
 * Fields
 */
type Fields = readonly FieldType<unknown>[]

/**
 * Finds what a field is made of
 * @class
 */
export class FieldParts {
  /**
   * Nothing inside
   */
  private static readonly none: Fields = []

  /**
   * Fields right inside every family, packets left out
   */
  private static readonly table: FamilyTable<[], Fields> = {
    number: (): Fields => FieldParts.none,
    quantized: (): Fields => FieldParts.none,
    bigint: (): Fields => FieldParts.none,
    boolean: (): Fields => FieldParts.none,
    text: (): Fields => FieldParts.none,
    bytes: (): Fields => FieldParts.none,
    uuid: (): Fields => FieldParts.none,
    flags: (): Fields => FieldParts.none,
    date: (): Fields => FieldParts.none,
    choice: (): Fields => FieldParts.none,
    literal: (): Fields => FieldParts.none,
    list: (field: ListField<unknown>): Fields => [field.item],
    set: (field: SetField<unknown>): Fields => [field.item],
    tuple: (field: TupleField<readonly unknown[]>): Fields => field.items,
    map: (field: MapField<unknown, unknown>): Fields => [
      field.key,
      field.value,
    ],
    union: (field: UnionField<unknown>): Fields => field.members,
    discriminated: (): Fields => FieldParts.none,
    optional: (field: OptionalField<unknown>): Fields => [field.inner],
    nested: (): Fields => FieldParts.none,
    json: (): Fields => FieldParts.none,
    transform: (field: TransformField<unknown, unknown>): Fields => [
      field.inner,
    ],
    fallback: (field: FallbackField<unknown>): Fields => [field.inner],
    custom: (): Fields => FieldParts.none,
  }

  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Whether a field or anything inside it passes a test
   * @param field any field
   * @param test what to look for
   * @param seen packets already looked at
   */
  public static some(
    field: FieldType<unknown>,
    test: (field: FieldType<unknown>) => boolean,
    seen: Set<unknown>,
  ): boolean {
    if (test(field)) return true

    return (
      FieldParts.of(field).some((part: FieldType<unknown>): boolean =>
        FieldParts.some(part, test, seen),
      ) ||
      FieldParts.packets(field).some((type: SchemaType<unknown>): boolean =>
        FieldParts.packetSome(type, test, seen),
      )
    )
  }

  /**
   * Whether any field of a packet passes a test
   * @param type packet class
   * @param test what to look for
   * @param seen packets already looked at
   */
  public static packetSome(
    type: SchemaType<unknown>,
    test: (field: FieldType<unknown>) => boolean,
    seen: Set<unknown>,
  ): boolean {
    if (seen.has(type)) return false

    seen.add(type)
    return type.schema.entries.some((entry: SchemaEntry): boolean =>
      FieldParts.some(entry.field, test, seen),
    )
  }

  /**
   * How many packets deep a packet goes, or null if it holds itself
   * @param type packet class
   * @param active packets being looked at
   */
  public static depth(
    type: SchemaType<unknown>,
    active: Set<unknown> = new Set<unknown>(),
  ): number | null {
    if (active.has(type)) return null

    active.add(type)
    const depth = FieldParts.deepest(
      type.schema.entries.map((entry: SchemaEntry): number | null =>
        FieldParts.fieldDepth(entry.field, active),
      ),
    )
    active.delete(type)
    return depth
  }

  /**
   * Fields right inside a field, packets left out
   * @param field any field
   */
  private static of(field: FieldType<unknown>): Fields {
    return FieldFamily.run<[], Fields>(FieldParts.table, field)
  }

  /**
   * Packets right inside a field
   * @param field any field
   */
  private static packets(
    field: FieldType<unknown>,
  ): readonly SchemaType<unknown>[] {
    if (field instanceof NestedField) return [field.type]
    if (!DiscriminatedField.is(field)) return []

    return field.entries.map(
      (entry: DiscriminatedEntry): SchemaType<unknown> => entry.type,
    )
  }

  /**
   * How many packets deep a field goes, or null
   * @param field any field
   * @param active packets being looked at
   */
  private static fieldDepth(
    field: FieldType<unknown>,
    active: Set<unknown>,
  ): number | null {
    return FieldParts.deepest([
      ...FieldParts.of(field).map((part: FieldType<unknown>): number | null =>
        FieldParts.fieldDepth(part, active),
      ),
      ...FieldParts.packets(field).map(
        (type: SchemaType<unknown>): number | null => {
          const depth = FieldParts.depth(type, active)
          return depth === null ? null : 1 + depth
        },
      ),
    ])
  }

  /**
   * Largest of several depths, or null if one has no end
   * @param depths how deep each part goes
   */
  private static deepest(depths: readonly (number | null)[]): number | null {
    let deepest = 0
    for (const depth of depths) {
      if (depth === null) return null
      if (depth > deepest) deepest = depth
    }

    return deepest
  }
}
