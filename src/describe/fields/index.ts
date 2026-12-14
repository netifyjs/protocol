import type { FieldType } from '../../field/base/index.ts'
import { DiscriminatedField } from '../../field/discriminated/index.ts'
import { FallbackField } from '../../field/fallback/index.ts'
import { ListField } from '../../field/list/index.ts'
import { MapField } from '../../field/map/index.ts'
import { NestedField } from '../../field/nested/index.ts'
import { OptionalField } from '../../field/optional/index.ts'
import { SetField } from '../../field/set/index.ts'
import { TransformField } from '../../field/transform/index.ts'
import { TupleField } from '../../field/tuple/index.ts'
import { UnionField } from '../../field/union/index.ts'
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
    const leaf = LeafDescriber.of(field)
    if (leaf !== null) return leaf

    if (field instanceof OptionalField) {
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
    }

    if (FallbackField.is(field)) {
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
    }

    if (TransformField.is(field)) {
      return {
        /**
         * Transform kind
         */
        kind: field.kind,
        /**
         * Wire representation field
         */
        inner: FieldDescriber.describeField(field.inner, seen),
      }
    }

    if (field instanceof ListField) {
      return {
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
      }
    }

    if (field instanceof SetField) {
      return {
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
      }
    }

    if (TupleField.is(field)) {
      return {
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
      }
    }

    if (field instanceof MapField) {
      return {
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
      }
    }

    if (field instanceof UnionField) {
      return {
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
      }
    }

    if (DiscriminatedField.is(field)) {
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
    }

    if (field instanceof NestedField) {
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
    }

    return {
      /**
       * Fallback kind
       */
      kind: field.kind,
    }
  }
}
