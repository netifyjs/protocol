import type { FieldType } from '../../../field/base/index.ts'
import type { BytesField } from '../../../field/bytes/index.ts'
import type { ChoiceField } from '../../../field/choice/index.ts'
import type {
  DiscriminatedEntry,
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../../field/discriminated/index.ts'
import type { FallbackField } from '../../../field/fallback/index.ts'
import { type FamilyTable, FieldFamily } from '../../../field/family/index.ts'
import type { FlagsField } from '../../../field/flags/index.ts'
import type { JsonField } from '../../../field/json/index.ts'
import type { ListField } from '../../../field/list/index.ts'
import type { MapField } from '../../../field/map/index.ts'
import type { NestedField } from '../../../field/nested/index.ts'
import type { NumberField, NumberKind } from '../../../field/number/index.ts'
import type { OptionalField } from '../../../field/optional/index.ts'
import type { QuantizedField } from '../../../field/quantized/index.ts'
import type { SetField } from '../../../field/set/index.ts'
import type { TextField } from '../../../field/text/index.ts'
import type { TransformField } from '../../../field/transform/index.ts'
import type { TupleField } from '../../../field/tuple/index.ts'
import type { UnionField } from '../../../field/union/index.ts'
import { UuidField } from '../../../field/uuid/index.ts'
import type { SchemaEntry, SchemaType } from '../../../schema/index.ts'

/**
 * What a field takes on binary wires
 */
export type BinaryTrait = {
  /**
   * Fewest bytes it takes, nothing for custom fields
   */
  readonly least: number

  /**
   * Fewest bytes it takes, one for custom fields
   */
  readonly counted: number

  /**
   * Most bytes it takes, or null
   */
  readonly most: number | null

  /**
   * Whether its size is known exactly before it's written
   */
  readonly exact: boolean
}

/**
 * Works out what fields take on binary wires
 * @class
 */
export class BinaryTraits {
  /**
   * Most bytes each kind of number takes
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
   * Traits of every family of field
   */
  private static readonly table: FamilyTable<[Set<unknown>], BinaryTrait> = {
    number: (field: NumberField): BinaryTrait =>
      field.kind === 'varint' || field.kind === 'varuint'
        ? { least: 1, counted: 1, most: 8, exact: false }
        : BinaryTraits.fixed(BinaryTraits.widths[field.kind]),
    quantized: (field: QuantizedField): BinaryTrait =>
      BinaryTraits.fixed(field.width),
    bigint: (): BinaryTrait => BinaryTraits.fixed(8),
    boolean: (): BinaryTrait => BinaryTraits.fixed(1),
    text: (field: TextField): BinaryTrait =>
      BinaryTraits.prefixed(field.prefix, false),
    bytes: (field: BytesField): BinaryTrait =>
      field.fixed === null
        ? BinaryTraits.prefixed(field.prefix, true)
        : BinaryTraits.fixed(field.fixed),
    uuid: (): BinaryTrait => BinaryTraits.fixed(UuidField.byteLength),
    flags: (field: FlagsField<string>): BinaryTrait =>
      BinaryTraits.fixed(field.width),
    date: (): BinaryTrait => BinaryTraits.fixed(8),
    choice: (field: ChoiceField<string>): BinaryTrait =>
      BinaryTraits.fixed(field.width),
    literal: (): BinaryTrait => BinaryTraits.fixed(0),
    list: (field: ListField<unknown>, seen: Set<unknown>): BinaryTrait =>
      BinaryTraits.prefixed(
        field.prefix,
        BinaryTraits.of(field.item, seen).exact,
      ),
    set: (field: SetField<unknown>, seen: Set<unknown>): BinaryTrait =>
      BinaryTraits.prefixed(
        field.prefix,
        BinaryTraits.of(field.item, seen).exact,
      ),
    tuple: (
      field: TupleField<readonly unknown[]>,
      seen: Set<unknown>,
    ): BinaryTrait => BinaryTraits.together(field.items, seen),
    map: (field: MapField<unknown, unknown>, seen: Set<unknown>): BinaryTrait =>
      BinaryTraits.prefixed(
        field.prefix,
        BinaryTraits.together([field.key, field.value], seen).exact,
      ),
    union: (field: UnionField<unknown>, seen: Set<unknown>): BinaryTrait =>
      BinaryTraits.either(field, seen),
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      seen: Set<unknown>,
    ): BinaryTrait => BinaryTraits.variant(field, seen),
    optional: (
      field: OptionalField<unknown>,
      seen: Set<unknown>,
    ): BinaryTrait =>
      BinaryTraits.prefixed(1, BinaryTraits.of(field.inner, seen).exact),
    nested: (field: NestedField<unknown>, seen: Set<unknown>): BinaryTrait =>
      BinaryTraits.packet(field.type, seen),
    json: (field: JsonField): BinaryTrait =>
      BinaryTraits.prefixed(field.prefix, false),
    transform: (
      field: TransformField<unknown, unknown>,
      seen: Set<unknown>,
    ): BinaryTrait => BinaryTraits.of(field.inner, seen),
    fallback: (
      field: FallbackField<unknown>,
      seen: Set<unknown>,
    ): BinaryTrait => BinaryTraits.of(field.inner, seen),
    custom: (): BinaryTrait => ({
      least: 0,
      counted: 1,
      most: null,
      exact: true,
    }),
  }

  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * What a field takes
   * @param field any field
   * @param seen packets being looked at
   */
  public static of(
    field: FieldType<unknown>,
    seen: Set<unknown> = new Set<unknown>(),
  ): BinaryTrait {
    return FieldFamily.run<[Set<unknown>], BinaryTrait>(
      BinaryTraits.table,
      field,
      seen,
    )
  }

  /**
   * What several fields take in a row
   * @param fields fields in wire order
   * @param seen packets being looked at
   */
  public static together(
    fields: readonly FieldType<unknown>[],
    seen: Set<unknown> = new Set<unknown>(),
  ): BinaryTrait {
    let least = 0
    let counted = 0
    let most: number | null = 0
    let exact = true
    for (const field of fields) {
      const trait = BinaryTraits.of(field, seen)
      least += trait.least
      counted += trait.counted
      most = most === null || trait.most === null ? null : most + trait.most
      exact &&= trait.exact
    }

    return { least, counted, most, exact }
  }

  /**
   * What a packet's fields take
   * @param type packet class
   * @param seen packets being looked at
   */
  public static packet(
    type: SchemaType<unknown>,
    seen: Set<unknown> = new Set<unknown>(),
  ): BinaryTrait {
    if (seen.has(type)) return BinaryTraits.prefixed(0, false)

    seen.add(type)
    const trait = BinaryTraits.together(
      type.schema.entries.map(
        (entry: SchemaEntry): FieldType<unknown> => entry.field,
      ),
      seen,
    )
    seen.delete(type)
    return trait
  }

  /**
   * Bytes a field always takes, or null
   * @param field any field
   */
  public static width(field: FieldType<unknown>): number | null {
    const { least, most, exact } = BinaryTraits.of(field)
    return exact && least === most ? most : null
  }

  /**
   * A field that always takes the same
   * @param width bytes it takes
   */
  private static fixed(width: number): BinaryTrait {
    return { least: width, counted: width, most: width, exact: true }
  }

  /**
   * A field of any size behind a prefix
   * @param prefix bytes in front
   * @param exact whether its size is known before it's written
   */
  private static prefixed(prefix: number, exact: boolean): BinaryTrait {
    return { least: prefix, counted: prefix, most: null, exact }
  }

  /**
   * One of several fields behind its index
   * @param field the union field
   * @param seen packets being looked at
   */
  private static either(
    field: UnionField<unknown>,
    seen: Set<unknown>,
  ): BinaryTrait {
    let most: number | null = 0
    for (const member of field.members) {
      const each = BinaryTraits.of(member, seen).most
      most = most === null || each === null ? null : Math.max(most, each)
    }

    return {
      least: 1,
      counted: 1,
      most: most === null ? null : 1 + most,
      exact: false,
    }
  }

  /**
   * One of several packets behind its index
   * @param field the discriminated field
   * @param seen packets being looked at
   */
  private static variant(
    field: DiscriminatedField<DiscriminatedVariants>,
    seen: Set<unknown>,
  ): BinaryTrait {
    const traits = field.entries.map((entry: DiscriminatedEntry): BinaryTrait =>
      BinaryTraits.packet(entry.type, seen),
    )

    return {
      least:
        1 +
        Math.min(...traits.map((trait: BinaryTrait): number => trait.least)),
      counted:
        1 +
        Math.min(...traits.map((trait: BinaryTrait): number => trait.counted)),
      most: null,
      exact: traits.every((trait: BinaryTrait): boolean => trait.exact),
    }
  }
}
