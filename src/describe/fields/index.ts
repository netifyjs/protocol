import type { FieldType } from '../../field/base/index.ts'
import type {
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../field/discriminated/index.ts'
import type { FallbackField } from '../../field/fallback/index.ts'
import { type FamilyTable, FieldFamily } from '../../field/family/index.ts'
import type { ListField } from '../../field/list/index.ts'
import type { MapField } from '../../field/map/index.ts'
import type { NestedField } from '../../field/nested/index.ts'
import type { OptionalField } from '../../field/optional/index.ts'
import type { SetField } from '../../field/set/index.ts'
import type { TransformField } from '../../field/transform/index.ts'
import type { TupleField } from '../../field/tuple/index.ts'
import type { UnionField } from '../../field/union/index.ts'
import type { Schema } from '../../schema/index.ts'
import type { FieldDescription } from '../field/index.ts'
import { LeafDescriber } from '../leaves/index.ts'
import { TypeName } from '../name/index.ts'
import type { SchemaDescription } from '../schema/index.ts'

/**
 * Builds structured descriptions for schemas and individual fields
 * @class
 */
export class FieldDescriber {
  /**
   * Describes values with nothing inside
   * @param field what it holds
   */
  private static readonly leaf = (
    field: FieldType<unknown>,
  ): FieldDescription => {
    return (
      LeafDescriber.of(field) ?? {
        /**
         * Field kind
         */
        kind: field.kind,
      }
    )
  }

  /**
   * How every family is described
   */
  private static readonly table: FamilyTable<[Set<Schema>], FieldDescription> =
    {
      number: FieldDescriber.leaf,
      quantized: FieldDescriber.leaf,
      bigint: FieldDescriber.leaf,
      boolean: FieldDescriber.leaf,
      text: FieldDescriber.leaf,
      bytes: FieldDescriber.leaf,
      uuid: FieldDescriber.leaf,
      flags: FieldDescriber.leaf,
      date: FieldDescriber.leaf,
      choice: FieldDescriber.leaf,
      literal: FieldDescriber.leaf,
      list: (
        field: ListField<unknown>,
        seen: Set<Schema>,
      ): FieldDescription => ({
        /**
         * List kind
         */
        kind: field.kind,
        /**
         * Item field shape
         */
        items: FieldDescriber.describeField(field.item, seen),
        ...(field.min > 0 ? { min: field.min } : {}),
        ...(field.max !== null ? { max: field.max } : {}),
      }),
      set: (field: SetField<unknown>, seen: Set<Schema>): FieldDescription => ({
        /**
         * Set kind
         */
        kind: field.kind,
        /**
         * Item field shape
         */
        items: FieldDescriber.describeField(field.item, seen),
        ...(field.min > 0 ? { min: field.min } : {}),
        ...(field.max !== null ? { max: field.max } : {}),
      }),
      tuple: (
        field: TupleField<readonly unknown[]>,
        seen: Set<Schema>,
      ): FieldDescription => ({
        /**
         * Tuple kind
         */
        kind: field.kind,
        /**
         * Positional item shapes
         */
        items: field.items.map((item: FieldType<unknown>): FieldDescription =>
          FieldDescriber.describeField(item, seen),
        ),
      }),
      map: (
        field: MapField<unknown, unknown>,
        seen: Set<Schema>,
      ): FieldDescription => ({
        /**
         * Map kind
         */
        kind: field.kind,
        /**
         * Key and value shapes
         */
        entries: {
          /**
           * Key shape
           */
          key: FieldDescriber.describeField(field.key, seen),
          /**
           * Value shape
           */
          value: FieldDescriber.describeField(field.value, seen),
        },
        ...(field.min > 0 ? { min: field.min } : {}),
        ...(field.max !== null ? { max: field.max } : {}),
      }),
      union: (
        field: UnionField<unknown>,
        seen: Set<Schema>,
      ): FieldDescription => ({
        /**
         * Union kind
         */
        kind: field.kind,
        /**
         * Member field shapes
         */
        members: field.members.map(
          (member: FieldType<unknown>): FieldDescription =>
            FieldDescriber.describeField(member, seen),
        ),
      }),
      discriminated: (
        field: DiscriminatedField<DiscriminatedVariants>,
        seen: Set<Schema>,
      ): FieldDescription => {
        const variants: Record<string, SchemaDescription | string> = {}
        for (const entry of field.entries) {
          const variantSchema = entry.type.schema
          variants[entry.name] = seen.has(variantSchema)
            ? TypeName.of(entry.type)
            : FieldDescriber.describeSchema(variantSchema, seen)
        }

        return {
          /**
           * Discriminated union kind
           */
          kind: field.kind,
          /**
           * Discriminator property name
           */
          tag: field.tag,
          /**
           * Variant schemas keyed by wire tag name
           */
          variants,
        }
      },
      optional: (
        field: OptionalField<unknown>,
        seen: Set<Schema>,
      ): FieldDescription => {
        const inner = FieldDescriber.describeField(field.inner, seen)
        return {
          ...inner,
          /**
           * Marks field as optional
           */
          optional: true,
          /**
           * Wrapped inner field description
           */
          inner,
        }
      },
      nested: (
        field: NestedField<unknown>,
        seen: Set<Schema>,
      ): FieldDescription => {
        const nestedSchema = field.type.schema
        const name = TypeName.of(field.type)
        return {
          /**
           * Nested packet kind
           */
          kind: field.kind,
          /**
           * Nested fields or recursive name
           */
          nested: seen.has(nestedSchema)
            ? name
            : FieldDescriber.describeSchema(nestedSchema, seen),
        }
      },
      json: FieldDescriber.leaf,
      transform: (
        field: TransformField<unknown, unknown>,
        seen: Set<Schema>,
      ): FieldDescription => ({
        /**
         * Transform kind
         */
        kind: field.kind,
        /**
         * Wire representation field
         */
        inner: FieldDescriber.describeField(field.inner, seen),
      }),
      fallback: (
        field: FallbackField<unknown>,
        seen: Set<Schema>,
      ): FieldDescription => {
        const inner = FieldDescriber.describeField(field.inner, seen)
        return {
          ...inner,
          /**
           * Marks defaulted field as optional on input
           */
          optional: true,
          /**
           * Fallback value
           */
          default: field.value,
          /**
           * Wrapped inner field description
           */
          inner,
        }
      },
      custom: FieldDescriber.leaf,
    }

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Describes every field in a schema
   * @param schema packet schema to inspect
   * @param seen schemas currently being walked
   */
  public static describeSchema(
    schema: Schema,
    seen: Set<Schema> = new Set<Schema>(),
  ): SchemaDescription {
    seen.add(schema)
    const out: Record<string, FieldDescription> = {}

    for (const entry of schema.entries) {
      out[entry.name] = FieldDescriber.describeField(entry.field, seen)
    }

    seen.delete(schema)
    return out
  }

  /**
   * Describes one field and any fields nested inside it
   * @param field field definition to inspect
   * @param seen schemas currently being walked
   */
  public static describeField(
    field: FieldType<unknown>,
    seen: Set<Schema> = new Set<Schema>(),
  ): FieldDescription {
    return FieldFamily.run<[Set<Schema>], FieldDescription>(
      FieldDescriber.table,
      field,
      seen,
    )
  }
}
