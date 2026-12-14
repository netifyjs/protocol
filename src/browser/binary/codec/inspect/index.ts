import type { FieldType } from '../../../../field/base/index.ts'
import { BigIntField } from '../../../../field/bigint/index.ts'
import { BytesField } from '../../../../field/bytes/index.ts'
import { ChoiceField } from '../../../../field/choice/index.ts'
import { CustomField } from '../../../../field/custom/index.ts'
import { DateField } from '../../../../field/date/index.ts'
import {
  DiscriminatedField,
  type DiscriminatedEntry,
} from '../../../../field/discriminated/index.ts'
import { FallbackField } from '../../../../field/fallback/index.ts'
import { FlagsField } from '../../../../field/flags/index.ts'
import { JsonField } from '../../../../field/json/index.ts'
import { ListField } from '../../../../field/list/index.ts'
import { LiteralField } from '../../../../field/literal/index.ts'
import { MapField } from '../../../../field/map/index.ts'
import { NestedField } from '../../../../field/nested/index.ts'
import { NumberField, type NumberKind } from '../../../../field/number/index.ts'
import { OptionalField } from '../../../../field/optional/index.ts'
import { QuantizedField } from '../../../../field/quantized/index.ts'
import { SetField } from '../../../../field/set/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import { TransformField } from '../../../../field/transform/index.ts'
import { TupleField } from '../../../../field/tuple/index.ts'
import { UnionField } from '../../../../field/union/index.ts'
import { UuidField } from '../../../../field/uuid/index.ts'
import type { SchemaEntry, SchemaType } from '../../../../schema/index.ts'

/**
 * Static schema checks and wire size bounds for binary shapes
 * @class
 */
export class BinaryFieldInspector {
  /**
   * Fixed byte widths for numeric field kinds
   */
  private static readonly widths: Readonly<Record<NumberKind, number>> = {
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
   * Why a packet cannot be encoded on a binary wire, or null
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
   * Whether a field validates its own children while reading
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
      case 'flags':
      case 'date':
        return true
      default:
        return false
    }
  }

  /**
   * Minimum bytes a field occupies on the wire
   * @param field field descriptor
   * @param seen visited nested classes
   * @param custom byte estimate for custom fields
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
   * Minimum bytes one map entry occupies
   * @param field map field descriptor
   * @param custom byte estimate for custom fields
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
   * Whether a field consumes all remaining bytes
   * @param field field descriptor
   */
  private static rest(field: FieldType<unknown>): boolean {
    return (
      field instanceof BytesField && field.fixed === null && field.prefix === 0
    )
  }

  /**
   * Child fields inside composite wrappers, or null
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
   * Whether a field contains a trailing bytes field anywhere inside
   * @param field field descriptor
   * @param seen visited nested classes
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
