import type { FieldType } from '../../../field/base/index.ts'
import { BigIntField } from '../../../field/bigint/index.ts'
import { BooleanField } from '../../../field/boolean/index.ts'
import { BytesField } from '../../../field/bytes/index.ts'
import { ChoiceField } from '../../../field/choice/index.ts'
import { CustomField } from '../../../field/custom/index.ts'
import { DateField } from '../../../field/date/index.ts'
import {
  DiscriminatedField,
  type DiscriminatedEntry,
} from '../../../field/discriminated/index.ts'
import { FallbackField } from '../../../field/fallback/index.ts'
import { FlagsField } from '../../../field/flags/index.ts'
import { JsonField } from '../../../field/json/index.ts'
import { ListField } from '../../../field/list/index.ts'
import { LiteralField } from '../../../field/literal/index.ts'
import { MapField } from '../../../field/map/index.ts'
import { NestedField } from '../../../field/nested/index.ts'
import { NumberField, type NumberKind } from '../../../field/number/index.ts'
import { OptionalField } from '../../../field/optional/index.ts'
import { QuantizedField } from '../../../field/quantized/index.ts'
import { SetField } from '../../../field/set/index.ts'
import { TextField } from '../../../field/text/index.ts'
import { TransformField } from '../../../field/transform/index.ts'
import { TupleField } from '../../../field/tuple/index.ts'
import { UnionField } from '../../../field/union/index.ts'
import { UuidField } from '../../../field/uuid/index.ts'
import type { SchemaEntry, SchemaType } from '../../../schema/index.ts'

/**
 * Static schema checks and wire size bounds for binary shapes
 * @class
 */
export class BinaryFieldInspector {
  /**
   * Most bytes each kind of number takes
   */
  public static readonly widths: Readonly<Record<NumberKind, number>> = {
    int8: 1,
    uint8: 1,
    int16: 2,
    uint16: 2,
    int32: 4,
    uint32: 4,
    float32: 4,
    float64: 8,
    varint: 8,
    varuint: 8,
  }

  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Why a packet can't go on a binary wire, or null
   * @param type packet class
   */
  public static refusal(type: SchemaType<unknown>): string | null {
    const entries = type.schema.entries
    const seen = new Set<unknown>()

    for (let index = 0; index < entries.length; index++) {
      const field = entries[index]?.field
      if (field === undefined) continue

      const last = index === entries.length - 1
      if (BinaryFieldInspector.rest(field) && last) continue
      if (BinaryFieldInspector.holdsRest(field, seen)) {
        return 'Rest of the packet must come last'
      }
    }

    return null
  }

  /**
   * Whether a field holds others, each checked on its own as it's read
   * @param field field descriptor
   */
  public static holder(field: FieldType<unknown>): boolean {
    switch (field.kind) {
      case 'list':
      case 'set':
      case 'tuple':
      case 'map':
      case 'union':
      case 'discriminated':
      case 'optional':
      case 'nested':
      case 'default':
      case 'transform':
        return true
      default:
        return false
    }
  }

  /**
   * Whether a field's bound always equals its exact encoded byte length
   * @param field field descriptor
   * @param seen packets already visited
   */
  public static exact(
    field: FieldType<unknown>,
    seen: Set<unknown> = new Set<unknown>(),
  ): boolean {
    if (
      (field instanceof NumberField &&
        field.kind !== 'varint' &&
        field.kind !== 'varuint') ||
      field instanceof BigIntField ||
      field instanceof QuantizedField ||
      field instanceof BooleanField ||
      field instanceof UuidField ||
      FlagsField.is(field) ||
      field instanceof DateField ||
      ChoiceField.is(field) ||
      field instanceof LiteralField ||
      field instanceof BytesField
    ) {
      return true
    }

    if (FallbackField.is(field) || field instanceof OptionalField) {
      return BinaryFieldInspector.exact(field.inner, seen)
    }

    if (field instanceof ListField || field instanceof SetField) {
      return BinaryFieldInspector.exact(field.item, seen)
    }

    if (TupleField.is(field)) {
      return field.items.every((item: FieldType<unknown>): boolean =>
        BinaryFieldInspector.exact(item, seen),
      )
    }

    if (field instanceof MapField) {
      return (
        BinaryFieldInspector.exact(field.key, seen) &&
        BinaryFieldInspector.exact(field.value, seen)
      )
    }

    if (field instanceof NestedField) {
      if (seen.has(field.type)) return false

      seen.add(field.type)
      const ok = field.type.schema.entries.every(
        (entry: SchemaEntry): boolean =>
          BinaryFieldInspector.exact(entry.field, seen),
      )
      seen.delete(field.type)
      return ok
    }

    if (DiscriminatedField.is(field)) {
      for (const entry of field.entries) {
        if (seen.has(entry.type)) return false

        seen.add(entry.type)
        const ok = entry.type.schema.entries.every(
          (child: SchemaEntry): boolean =>
            BinaryFieldInspector.exact(child.field, seen),
        )
        seen.delete(entry.type)
        if (!ok) return false
      }

      return true
    }

    return false
  }

  /**
   * Deepest nested packet depth reachable from a schema, or null if cyclic
   * @param type packet class
   * @param active schemas on the current walk
   */
  public static staticDepth(
    type: SchemaType<unknown>,
    active: Set<unknown> = new Set<unknown>(),
  ): number | null {
    if (active.has(type)) return null

    active.add(type)
    let deepest = 0
    for (const entry of type.schema.entries) {
      const depth = BinaryFieldInspector.fieldDepth(entry.field, active)
      if (depth === null) {
        active.delete(type)
        return null
      }

      if (depth > deepest) deepest = depth
    }

    active.delete(type)
    return deepest
  }

  /**
   * Deepest nested packet depth reachable through one field, or null if cyclic
   * @param field field descriptor
   * @param active schemas on the current walk
   */
  private static fieldDepth(
    field: FieldType<unknown>,
    active: Set<unknown>,
  ): number | null {
    if (field instanceof NestedField) {
      const depth = BinaryFieldInspector.staticDepth(field.type, active)
      return depth === null ? null : 1 + depth
    }

    if (DiscriminatedField.is(field)) {
      let deepest = 0
      for (const entry of field.entries) {
        const depth = BinaryFieldInspector.staticDepth(entry.type, active)
        if (depth === null) return null
        if (1 + depth > deepest) deepest = 1 + depth
      }

      return deepest
    }

    if (field instanceof ListField || field instanceof SetField) {
      return BinaryFieldInspector.fieldDepth(field.item, active)
    }

    if (
      field instanceof OptionalField ||
      FallbackField.is(field) ||
      TransformField.is(field)
    ) {
      return BinaryFieldInspector.fieldDepth(field.inner, active)
    }

    if (TupleField.is(field)) {
      let deepest = 0
      for (const item of field.items) {
        const depth = BinaryFieldInspector.fieldDepth(item, active)
        if (depth === null) return null
        if (depth > deepest) deepest = depth
      }

      return deepest
    }

    if (field instanceof MapField) {
      const keyDepth = BinaryFieldInspector.fieldDepth(field.key, active)
      if (keyDepth === null) return null

      const valueDepth = BinaryFieldInspector.fieldDepth(field.value, active)
      if (valueDepth === null) return null

      return keyDepth > valueDepth ? keyDepth : valueDepth
    }

    if (field instanceof UnionField) {
      let deepest = 0
      for (const member of field.members) {
        const depth = BinaryFieldInspector.fieldDepth(member, active)
        if (depth === null) return null
        if (depth > deepest) deepest = depth
      }

      return deepest
    }

    return 0
  }

  /**
   * Most bytes a field can take, or null
   * @param field any field
   * @param seen nested packet classes already on the current walk
   */
  public static most(
    field: FieldType<unknown>,
    seen: Set<unknown> = new Set<unknown>(),
  ): number | null {
    if (field instanceof NumberField) {
      return BinaryFieldInspector.widths[field.kind]
    }

    if (field instanceof QuantizedField) return field.width
    if (field instanceof BigIntField) return 8
    if (field instanceof BooleanField) return 1
    if (field instanceof UuidField) return UuidField.byteLength
    if (FlagsField.is(field)) return field.width
    if (field instanceof DateField) return 8
    if (ChoiceField.is(field)) return field.width
    if (field instanceof LiteralField) return 0
    if (field instanceof BytesField) return field.fixed
    if (FallbackField.is(field) || TransformField.is(field)) {
      return BinaryFieldInspector.most(field.inner, seen)
    }

    if (TupleField.is(field)) {
      return BinaryFieldInspector.total(field.items, seen)
    }

    if (field instanceof UnionField) {
      let widest = 0
      for (const member of field.members) {
        const size = BinaryFieldInspector.most(member, seen)
        if (size === null) return null
        if (size > widest) widest = size
      }

      return 1 + widest
    }

    if (field instanceof NestedField) {
      if (seen.has(field.type)) return null

      seen.add(field.type)
      const total = BinaryFieldInspector.total(
        field.type.schema.entries.map(
          (entry: SchemaEntry): FieldType<unknown> => entry.field,
        ),
        seen,
      )
      seen.delete(field.type)
      return total
    }

    return null
  }

  /**
   * Whether sizing a value works out something its writer needs
   * @param field any field
   */
  public static carried(field: FieldType<unknown>): boolean {
    if (field instanceof JsonField || field instanceof CustomField) return true
    if (!TransformField.is(field) && !(field instanceof UnionField)) {
      return false
    }

    return BinaryFieldInspector.most(field) === null
  }

  /**
   * Whether anything inside a packet is carried from sizing to writing
   * @param type packet class
   * @param seen packet classes already looked at
   */
  public static carries(
    type: SchemaType<unknown>,
    seen: Set<unknown> = new Set<unknown>(),
  ): boolean {
    if (seen.has(type)) return false

    seen.add(type)
    return type.schema.entries.some((entry: SchemaEntry): boolean =>
      BinaryFieldInspector.carriesIn(entry.field, seen),
    )
  }

  /**
   * Whether a field or anything inside it is carried
   * @param field any field
   * @param seen packet classes already looked at
   */
  private static carriesIn(
    field: FieldType<unknown>,
    seen: Set<unknown>,
  ): boolean {
    if (BinaryFieldInspector.carried(field)) return true
    if (field instanceof NestedField) {
      return BinaryFieldInspector.carries(field.type, seen)
    }

    if (DiscriminatedField.is(field)) {
      return field.entries.some((entry: DiscriminatedEntry): boolean =>
        BinaryFieldInspector.carries(entry.type, seen),
      )
    }

    const inside =
      field instanceof ListField || field instanceof SetField
        ? [field.item]
        : field instanceof OptionalField
          ? [field.inner]
          : (BinaryFieldInspector.inside(field) ?? [])
    return inside.some((each: FieldType<unknown>): boolean =>
      BinaryFieldInspector.carriesIn(each, seen),
    )
  }

  /**
   * Most bytes several fields take together, or null
   * @param fields fields in wire order
   * @param seen nested packet classes already on the current walk
   */
  private static total(
    fields: readonly FieldType<unknown>[],
    seen: Set<unknown>,
  ): number | null {
    let total = 0
    for (const field of fields) {
      const size = BinaryFieldInspector.most(field, seen)
      if (size === null) return null

      total += size
    }

    return total
  }

  /**
   * Fewest bytes a field takes on the wire
   * @param field field descriptor
   * @param seen packets being counted further out
   * @param custom bytes to count for each custom field
   */
  public static least(
    field: FieldType<unknown>,
    seen: Set<unknown>,
    custom: number,
  ): number {
    if (field instanceof NumberField) {
      return field.kind === 'varint' || field.kind === 'varuint'
        ? 1
        : BinaryFieldInspector.widths[field.kind]
    }

    if (field instanceof BigIntField) return 8
    if (field instanceof QuantizedField) return field.width
    if (field instanceof UuidField) return UuidField.byteLength
    if (FlagsField.is(field)) return field.width
    if (field instanceof DateField) return 8
    if (ChoiceField.is(field)) return field.width
    if (field instanceof BytesField) return field.fixed ?? field.prefix
    if (
      field instanceof TextField ||
      field instanceof JsonField ||
      field instanceof ListField ||
      field instanceof SetField ||
      field instanceof MapField
    ) {
      return field.prefix
    }

    if (field instanceof LiteralField) return 0
    if (TupleField.is(field)) {
      return field.items.reduce(
        (total: number, item: FieldType<unknown>): number =>
          total + BinaryFieldInspector.least(item, seen, custom),
        0,
      )
    }

    if (FallbackField.is(field) || TransformField.is(field)) {
      return BinaryFieldInspector.least(field.inner, seen, custom)
    }

    if (DiscriminatedField.is(field)) {
      let smallest = Number.POSITIVE_INFINITY
      for (const entry of field.entries) {
        if (seen.has(entry.type)) return 1

        seen.add(entry.type)
        const total = entry.type.schema.entries.reduce(
          (sum: number, child: SchemaEntry): number =>
            sum + BinaryFieldInspector.least(child.field, seen, custom),
          0,
        )
        seen.delete(entry.type)
        if (total < smallest) smallest = total
      }

      return 1 + (smallest === Number.POSITIVE_INFINITY ? 0 : smallest)
    }

    if (field instanceof NestedField) {
      if (seen.has(field.type)) return 0

      seen.add(field.type)
      const total = field.type.schema.entries.reduce(
        (sum: number, entry: SchemaEntry): number =>
          sum + BinaryFieldInspector.least(entry.field, seen, custom),
        0,
      )

      seen.delete(field.type)
      return total
    }

    return field instanceof CustomField ? custom : 1
  }

  /**
   * Fewest bytes one map entry takes
   * @param field map field descriptor
   * @param custom bytes to count for each custom field
   */
  public static pair(
    field: MapField<unknown, unknown>,
    custom: number,
  ): number {
    return (
      BinaryFieldInspector.least(field.key, new Set<unknown>(), custom) +
      BinaryFieldInspector.least(field.value, new Set<unknown>(), custom)
    )
  }

  /**
   * Whether a field takes the rest of the packet
   * @param field field descriptor
   */
  private static rest(field: FieldType<unknown>): boolean {
    if (FallbackField.is(field)) return BinaryFieldInspector.rest(field.inner)
    if (TransformField.is(field)) return BinaryFieldInspector.rest(field.inner)

    return (
      field instanceof BytesField && field.prefix === 0 && field.fixed === null
    )
  }

  /**
   * Fields a tuple, map, union, default or transform holds, or null
   * @param field field descriptor
   */
  private static inside(
    field: FieldType<unknown>,
  ): readonly FieldType<unknown>[] | null {
    if (FallbackField.is(field)) return [field.inner]
    if (TransformField.is(field)) return [field.inner]
    if (TupleField.is(field)) return field.items
    if (field instanceof MapField) return [field.key, field.value]
    if (field instanceof UnionField) return field.members

    return null
  }

  /**
   * Whether a field takes the rest of the packet anywhere inside it
   * @param field field descriptor
   * @param seen packets already looked through
   */
  private static holdsRest(
    field: FieldType<unknown>,
    seen: Set<unknown>,
  ): boolean {
    if (BinaryFieldInspector.rest(field)) return true
    if (field instanceof ListField || field instanceof SetField) {
      return BinaryFieldInspector.holdsRest(field.item, seen)
    }

    if (field instanceof OptionalField) {
      return BinaryFieldInspector.holdsRest(field.inner, seen)
    }

    const inside = BinaryFieldInspector.inside(field)
    if (inside !== null) {
      return inside.some((each: FieldType<unknown>): boolean =>
        BinaryFieldInspector.holdsRest(each, seen),
      )
    }

    if (DiscriminatedField.is(field)) {
      return field.entries.some((entry: DiscriminatedEntry): boolean => {
        if (seen.has(entry.type)) return false

        seen.add(entry.type)
        return entry.type.schema.entries.some((child: SchemaEntry): boolean =>
          BinaryFieldInspector.holdsRest(child.field, seen),
        )
      })
    }

    if (!(field instanceof NestedField) || seen.has(field.type)) return false

    seen.add(field.type)
    return field.type.schema.entries.some((entry: SchemaEntry): boolean =>
      BinaryFieldInspector.holdsRest(entry.field, seen),
    )
  }
}
