import type { FieldType } from '../../field/base/index.ts'
import type {
  DiscriminatedField,
  DiscriminatedEntry,
  DiscriminatedVariants,
} from '../../field/discriminated/index.ts'
import { FallbackField } from '../../field/fallback/index.ts'
import { type FamilyTable, FieldFamily } from '../../field/family/index.ts'
import type { ListField } from '../../field/list/index.ts'
import type { MapField } from '../../field/map/index.ts'
import type { NestedField } from '../../field/nested/index.ts'
import { OptionalField } from '../../field/optional/index.ts'
import type { SetField } from '../../field/set/index.ts'
import type { TransformField } from '../../field/transform/index.ts'
import type { TupleField } from '../../field/tuple/index.ts'
import type { UnionField } from '../../field/union/index.ts'
import type { Schema, SchemaType } from '../../schema/index.ts'
import { JsonDefault } from '../defaults/index.ts'
import type { JsonSchema } from '../json/index.ts'
import { TypeName } from '../name/index.ts'
import type { JsonSchemaObject } from '../object/index.ts'
import { ScalarSchema } from '../scalars/index.ts'

/**
 * Mutable traversal state for building JSON Schema trees with recursive definitions
 */
export type JsonSchemaState = {
  /**
   * Active schemas on the traversal stack mapped to definition names
   */
  readonly visiting: Map<Schema, string>

  /**
   * Schemas referenced recursively that need entries in $defs
   */
  readonly referenced: Set<Schema>

  /**
   * Built definitions keyed by name
   */
  readonly defs: Record<string, JsonSchema>

  /**
   * Counter ensuring unique definition names
   */
  nextId: number
}

/**
 * Builds standard JSON Schema documents from packet schemas
 * @class
 */
export class JsonSchemaBuilder {
  /**
   * Describes values with nothing inside
   * @param field what it holds
   */
  private static readonly leaf = (field: FieldType<unknown>): JsonSchema => {
    return ScalarSchema.of(field) ?? {}
  }

  /**
   * How every family is described
   */
  private static readonly table: FamilyTable<[JsonSchemaState], JsonSchema> = {
    number: JsonSchemaBuilder.leaf,
    quantized: JsonSchemaBuilder.leaf,
    bigint: JsonSchemaBuilder.leaf,
    boolean: JsonSchemaBuilder.leaf,
    text: JsonSchemaBuilder.leaf,
    bytes: JsonSchemaBuilder.leaf,
    uuid: JsonSchemaBuilder.leaf,
    flags: JsonSchemaBuilder.leaf,
    date: JsonSchemaBuilder.leaf,
    choice: JsonSchemaBuilder.leaf,
    literal: JsonSchemaBuilder.leaf,
    list: (field: ListField<unknown>, state: JsonSchemaState): JsonSchema => ({
      /**
       * Array type
       */
      type: 'array',
      /**
       * Item schema
       */
      items: JsonSchemaBuilder.fieldSchema(field.item, state),
      ...(field.min > 0 ? { minItems: field.min } : {}),
      ...(field.max !== null ? { maxItems: field.max } : {}),
    }),
    set: (field: SetField<unknown>, state: JsonSchemaState): JsonSchema => ({
      /**
       * Array type
       */
      type: 'array',
      /**
       * Item schema
       */
      items: JsonSchemaBuilder.fieldSchema(field.item, state),
      /**
       * Every item must be unique
       */
      uniqueItems: true,
      ...(field.min > 0 ? { minItems: field.min } : {}),
      ...(field.max !== null ? { maxItems: field.max } : {}),
    }),
    tuple: (
      field: TupleField<readonly unknown[]>,
      state: JsonSchemaState,
    ): JsonSchema => ({
      /**
       * Array type
       */
      type: 'array',
      /**
       * Positional schemas
       */
      prefixItems: field.items.map((item: FieldType<unknown>): JsonSchema =>
        JsonSchemaBuilder.fieldSchema(item, state),
      ),
      /**
       * Exact tuple length lower bound
       */
      minItems: field.items.length,
      /**
       * Exact tuple length upper bound
       */
      maxItems: field.items.length,
      /**
       * Forbids extra items
       */
      items: false,
    }),
    map: (
      field: MapField<unknown, unknown>,
      state: JsonSchemaState,
    ): JsonSchema => ({
      /**
       * Object map type
       */
      type: 'object',
      /**
       * Value schema for every entry
       */
      additionalProperties: JsonSchemaBuilder.fieldSchema(field.value, state),
      ...(field.min > 0 ? { minProperties: field.min } : {}),
      ...(field.max !== null ? { maxProperties: field.max } : {}),
    }),
    union: (
      field: UnionField<unknown>,
      state: JsonSchemaState,
    ): JsonSchema => ({
      /**
       * Union member schemas
       */
      anyOf: field.members.map((member: FieldType<unknown>): JsonSchema =>
        JsonSchemaBuilder.fieldSchema(member, state),
      ),
    }),
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      state: JsonSchemaState,
    ): JsonSchema =>
      JsonSchemaBuilder.discriminatedSchema(field.tag, field.entries, state),
    optional: (
      field: OptionalField<unknown>,
      state: JsonSchemaState,
    ): JsonSchema => ({
      /**
       * Inner schema or null
       */
      anyOf: [
        JsonSchemaBuilder.fieldSchema(field.inner, state),
        {
          /**
           * Null option
           */
          type: 'null',
        },
      ],
    }),
    nested: (field: NestedField<unknown>, state: JsonSchemaState): JsonSchema =>
      JsonSchemaBuilder.nestedSchema(field.type, state),
    json: JsonSchemaBuilder.leaf,
    transform: (
      field: TransformField<unknown, unknown>,
      state: JsonSchemaState,
    ): JsonSchema => JsonSchemaBuilder.fieldSchema(field.inner, state),
    fallback: (
      field: FallbackField<unknown>,
      state: JsonSchemaState,
    ): JsonSchema => {
      const inner = JsonSchemaBuilder.fieldSchema(field.inner, state)
      const fallback = JsonDefault.from(field.value)
      return fallback === undefined ? inner : { ...inner, default: fallback }
    },
    custom: JsonSchemaBuilder.leaf,
  }

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Converts a packet schema into a standard JSON Schema object
   * @param schema packet schema to export
   */
  public static build(schema: Schema): JsonSchemaObject {
    const state: JsonSchemaState = {
      /**
       * Active schema stack
       */
      visiting: new Map<Schema, string>(),
      /**
       * Schemas needing $defs entries
       */
      referenced: new Set<Schema>(),
      /**
       * Collected $defs map
       */
      defs: {},
      /**
       * Unique definition counter
       */
      nextId: 0,
    }

    const rootName = 'Root'
    state.visiting.set(schema, rootName)
    const built = JsonSchemaBuilder.objectSchema(schema, state)
    state.visiting.delete(schema)

    if (state.referenced.has(schema)) {
      state.defs[rootName] = built
    }

    const hasDefs = Object.keys(state.defs).length > 0
    return hasDefs ? { ...built, $defs: state.defs } : built
  }

  /**
   * Builds a JSON Schema object definition for a packet schema
   * @param schema packet schema
   * @param state recursive definition tracking state
   */
  private static objectSchema(
    schema: Schema,
    state: JsonSchemaState,
  ): JsonSchemaObject {
    const properties: Record<string, JsonSchema> = {}
    const required: string[] = []

    for (const entry of schema.entries) {
      const field = entry.field
      properties[entry.name] = JsonSchemaBuilder.fieldSchema(field, state)
      if (!(field instanceof OptionalField) && !FallbackField.is(field)) {
        required.push(entry.name)
      }
    }

    return {
      /**
       * Packet root type
       */
      type: 'object',
      /**
       * Field properties
       */
      properties,
      /**
       * Required fields
       */
      required,
      /**
       * Forbids undeclared properties
       */
      additionalProperties: false,
    }
  }

  /**
   * Builds a JSON Schema node for a single field
   * @param field field definition
   * @param state recursive definition tracking state
   */
  private static fieldSchema(
    field: FieldType<unknown>,
    state: JsonSchemaState,
  ): JsonSchema {
    return FieldFamily.run<[JsonSchemaState], JsonSchema>(
      JsonSchemaBuilder.table,
      field,
      state,
    )
  }

  /**
   * Builds a oneOf JSON Schema node for a discriminated union field
   * @param tag discriminator property name
   * @param entries variant definitions
   * @param state recursive definition tracking state
   */
  private static discriminatedSchema(
    tag: string,
    entries: readonly DiscriminatedEntry[],
    state: JsonSchemaState,
  ): JsonSchema {
    return {
      /**
       * Tagged variant schemas
       */
      oneOf: entries.map((entry: DiscriminatedEntry): JsonSchema => {
        const variantSchema = entry.type.schema
        const activeName = state.visiting.get(variantSchema)
        if (activeName !== undefined) {
          state.referenced.add(variantSchema)
          return JsonSchemaBuilder.reference(activeName)
        }

        const defName = JsonSchemaBuilder.defName(entry.type, state)
        state.visiting.set(variantSchema, defName)
        const built = JsonSchemaBuilder.objectSchema(variantSchema, state)
        state.visiting.delete(variantSchema)

        const tagged: JsonSchema = {
          /**
           * Variant object type
           */
          type: 'object',
          /**
           * Variant properties including tag
           */
          properties: {
            [tag]: {
              /**
               * Exact variant tag
               */
              const: entry.name,
            },
            ...built.properties,
          },
          /**
           * Required properties including tag
           */
          required: [tag, ...built.required],
          /**
           * Forbids undeclared properties
           */
          additionalProperties: false,
        }

        if (state.referenced.has(variantSchema)) {
          state.defs[defName] = tagged
          return JsonSchemaBuilder.reference(defName)
        }

        return tagged
      }),
    }
  }

  /**
   * Builds a JSON Schema node for a nested packet field
   * @param type nested packet class
   * @param state recursive definition tracking state
   */
  private static nestedSchema(
    type: SchemaType<unknown>,
    state: JsonSchemaState,
  ): JsonSchema {
    const nestedSchema = type.schema
    const activeName = state.visiting.get(nestedSchema)
    if (activeName !== undefined) {
      state.referenced.add(nestedSchema)
      return JsonSchemaBuilder.reference(activeName)
    }

    const defName = JsonSchemaBuilder.defName(type, state)
    state.visiting.set(nestedSchema, defName)
    const built = JsonSchemaBuilder.objectSchema(nestedSchema, state)
    state.visiting.delete(nestedSchema)

    if (state.referenced.has(nestedSchema)) {
      state.defs[defName] = built
      return JsonSchemaBuilder.reference(defName)
    }

    return built
  }

  /**
   * Picks a unique $defs key for a packet class
   * @param type packet class
   * @param state recursive definition tracking state
   */
  private static defName(
    type: SchemaType<unknown>,
    state: JsonSchemaState,
  ): string {
    const rawName = TypeName.of(type)
    return rawName in state.defs || rawName === 'Root'
      ? `${rawName}_${String(++state.nextId)}`
      : rawName
  }

  /**
   * Creates a local $defs reference node
   * @param name target definition key
   */
  private static reference(name: string): JsonSchema {
    return {
      /**
       * Reference to recursive definition
       */
      $ref: `#/$defs/${name}`,
    }
  }
}
