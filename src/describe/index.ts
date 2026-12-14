import type { FieldKind, FieldType } from '../field/base/index.ts'
import { BigIntField } from '../field/bigint/index.ts'
import { BooleanField } from '../field/boolean/index.ts'
import { BytesField } from '../field/bytes/index.ts'
import { ChoiceField } from '../field/choice/index.ts'
import { CustomField } from '../field/custom/index.ts'
import { DateField } from '../field/date/index.ts'
import {
  DiscriminatedField,
  type DiscriminatedEntry,
} from '../field/discriminated/index.ts'
import { FallbackField } from '../field/fallback/index.ts'
import { FlagsField } from '../field/flags/index.ts'
import { JsonField } from '../field/json/index.ts'
import { ListField } from '../field/list/index.ts'
import { LiteralField, type LiteralValue } from '../field/literal/index.ts'
import { MapField } from '../field/map/index.ts'
import { NestedField } from '../field/nested/index.ts'
import { NumberField } from '../field/number/index.ts'
import { OptionalField } from '../field/optional/index.ts'
import { QuantizedField } from '../field/quantized/index.ts'
import { SetField } from '../field/set/index.ts'
import { TextField, type TextFormat } from '../field/text/index.ts'
import { TransformField } from '../field/transform/index.ts'
import { TupleField } from '../field/tuple/index.ts'
import { UnionField } from '../field/union/index.ts'
import { UuidField } from '../field/uuid/index.ts'
import type { Role } from '../protocol/index.ts'
import { Schema, type SchemaType } from '../schema/index.ts'
import { TreeShape } from '../tree/index.ts'

/**
 * Wire format spoken by a built-in protocol
 */
export type ProtocolFormat = 'binary' | 'msgpack' | 'json' | 'xml'

/**
 * Key and value descriptions for a map field
 */
export type MapEntryDescription = {
  /**
   * Key field shape
   */
  readonly key: FieldDescription

  /**
   * Value field shape
   */
  readonly value: FieldDescription
}

/**
 * Introspection metadata for one field in a schema
 */
export type FieldDescription = {
  /**
   * Field kind name
   */
  readonly kind: FieldKind

  /**
   * Minimum value, length or count
   */
  readonly min?: number | string

  /**
   * Maximum value, length or count
   */
  readonly max?: number | string

  /**
   * Bit precision for quantised numbers
   */
  readonly bits?: number

  /**
   * Regular expression pattern for strings
   */
  readonly pattern?: string

  /**
   * Built-in linear format check for strings
   */
  readonly format?: string

  /**
   * Restricts strings to ASCII code points
   */
  readonly ascii?: boolean

  /**
   * Rejects control characters in strings
   */
  readonly noControl?: boolean

  /**
   * Allowed values for choices
   */
  readonly choices?: readonly string[]

  /**
   * Declared flag names for a flags field
   */
  readonly flags?: readonly string[]

  /**
   * Discriminator property name for a discriminated union
   */
  readonly tag?: string

  /**
   * Variant schemas keyed by tag name for a discriminated union
   */
  readonly variants?: Readonly<Record<string, SchemaDescription | string>>

  /**
   * Whether the field may be null or omitted
   */
  readonly optional?: boolean

  /**
   * Nested packet fields, or packet name for recursive references
   */
  readonly nested?: SchemaDescription | string

  /**
   * List item description or tuple positional item descriptions
   */
  readonly items?: FieldDescription | readonly FieldDescription[]

  /**
   * Key and value descriptions for a map field
   */
  readonly entries?: MapEntryDescription

  /**
   * Member descriptions for a union field
   */
  readonly members?: readonly FieldDescription[]

  /**
   * Exact value for a literal field
   */
  readonly literal?: LiteralValue

  /**
   * Fallback value for a defaulted field
   */
  readonly default?: unknown

  /**
   * Underlying wire field for optional, default or transform fields
   */
  readonly inner?: FieldDescription

  /**
   * Nesting depth limit for free-form JSON fields
   */
  readonly depth?: number
}

/**
 * Introspection map of field names to descriptions
 */
export type SchemaDescription = Readonly<Record<string, FieldDescription>>

/**
 * Introspection metadata for one registered packet
 */
export type PacketDescription = {
  /**
   * Numeric opcode on binary protocols or wire name on named protocols
   */
  readonly id: number | string

  /**
   * Numeric opcode on binary protocols
   */
  readonly opcode?: number

  /**
   * Wire name on named protocols
   */
  readonly name?: string

  /**
   * Packet class name
   */
  readonly type: string

  /**
   * End allowed to send the packet, or null for both
   */
  readonly sender: Role | null

  /**
   * Schema fields in wire order
   */
  readonly fields: SchemaDescription
}

/**
 * Introspection summary of a configured protocol
 */
export type ProtocolDescription = {
  /**
   * Wire format name
   */
  readonly format: ProtocolFormat

  /**
   * Role this protocol speaks for
   */
  readonly role: Role

  /**
   * Maximum frame body size in bytes
   */
  readonly maxFrameLength: number

  /**
   * Whether version handshake is enabled
   */
  readonly handshake: boolean

  /**
   * Whether shard handoff is enabled
   */
  readonly sharded: boolean

  /**
   * Whether request and reply RPC is enabled
   */
  readonly rpc: boolean

  /**
   * Registered packets in registration order
   */
  readonly packets: readonly PacketDescription[]
}

/**
 * Standard JSON Schema node generated from a packet field or schema
 */
export type JsonSchema = {
  /**
   * JSON Schema primitive or container type
   */
  readonly type?:
    'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null'

  /**
   * Named properties of an object schema
   */
  readonly properties?: Readonly<Record<string, JsonSchema>>

  /**
   * Required property names
   */
  readonly required?: readonly string[]

  /**
   * Schema for extra properties, or false to forbid them
   */
  readonly additionalProperties?: boolean | JsonSchema

  /**
   * Smallest numeric value allowed
   */
  readonly minimum?: number

  /**
   * Largest numeric value allowed
   */
  readonly maximum?: number

  /**
   * Shortest string length allowed
   */
  readonly minLength?: number

  /**
   * Longest string length allowed
   */
  readonly maxLength?: number

  /**
   * Regular expression pattern for strings
   */
  readonly pattern?: string

  /**
   * String format hint such as uuid or date-time
   */
  readonly format?: string

  /**
   * Content encoding hint such as base64
   */
  readonly contentEncoding?: string

  /**
   * Fixed set of allowed values
   */
  readonly enum?: readonly string[]

  /**
   * Exact literal value allowed
   */
  readonly const?: LiteralValue

  /**
   * Array item schema, or false after tuple items
   */
  readonly items?: JsonSchema | false

  /**
   * Positional schemas for tuple items
   */
  readonly prefixItems?: readonly JsonSchema[]

  /**
   * Fewest array items allowed
   */
  readonly minItems?: number

  /**
   * Most array items allowed
   */
  readonly maxItems?: number

  /**
   * Requires every array item to be distinct
   */
  readonly uniqueItems?: boolean

  /**
   * Fewest object entries allowed
   */
  readonly minProperties?: number

  /**
   * Most object entries allowed
   */
  readonly maxProperties?: number

  /**
   * Alternative schemas for unions and optionals
   */
  readonly anyOf?: readonly JsonSchema[]

  /**
   * Exclusive alternative schemas for discriminated unions
   */
  readonly oneOf?: readonly JsonSchema[]

  /**
   * Default value for defaulted fields
   */
  readonly default?: unknown

  /**
   * Reference to a recursive schema definition
   */
  readonly $ref?: string

  /**
   * Reusable schema definitions for recursive nested packets
   */
  readonly $defs?: Readonly<Record<string, JsonSchema>>
}

/**
 * Top-level JSON Schema object generated from a packet Schema
 */
export type JsonSchemaObject = JsonSchema & {
  /**
   * Always object at the packet root
   */
  readonly type: 'object'

  /**
   * Field schemas keyed by property name
   */
  readonly properties: Readonly<Record<string, JsonSchema>>

  /**
   * Required field names
   */
  readonly required: readonly string[]

  /**
   * Unknown fields are rejected by default
   */
  readonly additionalProperties: false
}

/**
 * Internal registration record passed from a protocol to build descriptions
 */
export type RegisteredPacket = {
  /**
   * Numeric opcode or wire name
   */
  readonly id: number | string

  /**
   * Packet class carrying the schema
   */
  readonly type: SchemaType<object>

  /**
   * Direction the packet travels
   */
  readonly sender: Role | null
}

/**
 * Mutable state while building a JSON Schema tree with recursive definitions
 */
type JsonSchemaState = {
  /**
   * Active schemas currently on the traversal stack, mapped to def names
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
   * Counter ensuring unique def names
   */
  nextId: number
}

/**
 * Turns packet schemas and protocols into structured descriptions and JSON Schema
 * @class
 */
export class SchemaDescriber {
  /**
   * Only static builders
   */
  private constructor() {
    return
  }

  /**
   * Describes every field in a schema
   * @param schema packet schema to inspect
   * @param seen schemas currently being walked to guard cycles
   */
  public static describeSchema(
    schema: Schema,
    seen: Set<Schema> = new Set<Schema>(),
  ): SchemaDescription {
    seen.add(schema)
    const out: Record<string, FieldDescription> = {}

    for (const entry of schema.entries) {
      out[entry.name] = SchemaDescriber.describeField(entry.field, seen)
    }

    seen.delete(schema)
    return out
  }

  /**
   * Describes one field and any fields nested inside it
   * @param field field definition to inspect
   * @param seen schemas currently being walked to guard cycles
   */
  public static describeField(
    field: FieldType<unknown>,
    seen: Set<Schema> = new Set<Schema>(),
  ): FieldDescription {
    if (field instanceof NumberField) {
      return {
        /**
         * Numeric field kind
         */
        kind: field.kind,
        /**
         * Smallest allowed number
         */
        min: field.min,
        /**
         * Largest allowed number
         */
        max: field.max,
      }
    }

    if (field instanceof QuantizedField) {
      return {
        /**
         * Quantised field kind
         */
        kind: field.kind,
        /**
         * Bottom of the range
         */
        min: field.min,
        /**
         * Top of the range
         */
        max: field.max,
        /**
         * Bit precision
         */
        bits: field.bits,
      }
    }

    if (field instanceof BigIntField) {
      return {
        /**
         * 64 bit integer kind
         */
        kind: field.kind,
        /**
         * Smallest allowed bigint as decimal text
         */
        min: field.min.toString(),
        /**
         * Largest allowed bigint as decimal text
         */
        max: field.max.toString(),
      }
    }

    if (
      field instanceof BooleanField ||
      field instanceof CustomField ||
      field instanceof UuidField
    ) {
      return {
        /**
         * Field kind
         */
        kind: field.kind,
      }
    }

    if (field instanceof TextField) {
      return {
        /**
         * String kind
         */
        kind: field.kind,
        ...(field.min > 0 ? { min: field.min } : {}),
        ...(field.max !== null ? { max: field.max } : {}),
        ...(field.pattern !== null ? { pattern: field.pattern.source } : {}),
        ...(field.format !== null ? { format: field.format } : {}),
        ...(field.ascii ? { ascii: true } : {}),
        ...(field.noControl ? { noControl: true } : {}),
      }
    }

    if (field instanceof BytesField) {
      return {
        /**
         * Bytes kind
         */
        kind: field.kind,
        ...(field.min > 0 ? { min: field.min } : {}),
        ...(field.max !== null ? { max: field.max } : {}),
      }
    }

    if (FlagsField.is(field)) {
      return {
        /**
         * Flags kind
         */
        kind: field.kind,
        /**
         * Declared flag names
         */
        flags: [...field.names],
      }
    }

    if (field instanceof DateField) {
      return {
        /**
         * Date kind
         */
        kind: field.kind,
        ...(field.min !== null ? { min: field.min.toISOString() } : {}),
        ...(field.max !== null ? { max: field.max.toISOString() } : {}),
      }
    }

    if (ChoiceField.is(field)) {
      return {
        /**
         * Choice kind
         */
        kind: field.kind,
        /**
         * Allowed names
         */
        choices: [...field.names],
      }
    }

    if (field instanceof LiteralField) {
      return {
        /**
         * Literal kind
         */
        kind: field.kind,
        /**
         * Required exact value
         */
        literal: field.value as LiteralValue,
      }
    }

    if (field instanceof OptionalField) {
      const inner = SchemaDescriber.describeField(field.inner, seen)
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
      const inner = SchemaDescriber.describeField(field.inner, seen)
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
        inner: SchemaDescriber.describeField(field.inner, seen),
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
        items: SchemaDescriber.describeField(field.item, seen),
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
        items: SchemaDescriber.describeField(field.item, seen),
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
          SchemaDescriber.describeField(item, seen),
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
          key: SchemaDescriber.describeField(field.key, seen),
          /**
           * Value shape
           */
          value: SchemaDescriber.describeField(field.value, seen),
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
            SchemaDescriber.describeField(member, seen),
        ),
      }
    }

    if (DiscriminatedField.is(field)) {
      const variants: Record<string, SchemaDescription | string> = {}
      for (const entry of field.entries) {
        const variantSchema = entry.type.schema
        variants[entry.name] = seen.has(variantSchema)
          ? SchemaDescriber.typeName(entry.type)
          : SchemaDescriber.describeSchema(variantSchema, seen)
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
      const name = SchemaDescriber.typeName(field.type)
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
          : SchemaDescriber.describeSchema(nestedSchema, seen),
      }
    }

    if (field instanceof JsonField) {
      return {
        /**
         * Free-form JSON kind
         */
        kind: field.kind,
        /**
         * Maximum nesting depth
         */
        depth: field.depth,
      }
    }

    return {
      /**
       * Fallback kind
       */
      kind: field.kind,
    }
  }

  /**
   * Converts a packet Schema into a standard JSON Schema object
   * @param schema packet schema to export
   */
  public static toJsonSchema(schema: Schema): JsonSchemaObject {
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
    const built = SchemaDescriber.objectSchema(schema, state)
    state.visiting.delete(schema)

    if (state.referenced.has(schema)) {
      state.defs[rootName] = built
    }

    const hasDefs = Object.keys(state.defs).length > 0
    return hasDefs ? { ...built, $defs: state.defs } : built
  }

  /**
   * Builds a ProtocolDescription from a protocol's metadata and packet registry
   * @param format wire format name
   * @param role end the protocol speaks for
   * @param maxFrameLength maximum frame body size
   * @param handshake whether version handshake is enabled
   * @param sharded whether shard handoff is enabled
   * @param rpc whether RPC is enabled
   * @param packets registered packet records
   */
  public static describeProtocol(
    format: ProtocolFormat,
    role: Role,
    maxFrameLength: number,
    handshake: boolean,
    sharded: boolean,
    rpc: boolean,
    packets: readonly RegisteredPacket[],
  ): ProtocolDescription {
    return {
      /**
       * Wire format name
       */
      format,
      /**
       * Protocol role
       */
      role,
      /**
       * Maximum frame body size
       */
      maxFrameLength,
      /**
       * Version handshake flag
       */
      handshake,
      /**
       * Shard handoff flag
       */
      sharded,
      /**
       * RPC flag
       */
      rpc,
      /**
       * Registered packets
       */
      packets: packets.map((entry: RegisteredPacket): PacketDescription => {
        const fields = SchemaDescriber.describeSchema(entry.type.schema)
        const type = SchemaDescriber.typeName(entry.type)
        return typeof entry.id === 'number'
          ? {
              /**
               * Numeric identifier
               */
              id: entry.id,
              /**
               * Binary wire opcode
               */
              opcode: entry.id,
              /**
               * Packet class name
               */
              type,
              /**
               * Packet direction
               */
              sender: entry.sender,
              /**
               * Schema fields
               */
              fields,
            }
          : {
              /**
               * Wire name identifier
               */
              id: entry.id,
              /**
               * Packet wire name
               */
              name: entry.id,
              /**
               * Packet class name
               */
              type,
              /**
               * Packet direction
               */
              sender: entry.sender,
              /**
               * Schema fields
               */
              fields,
            }
      }),
    }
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
      properties[entry.name] = SchemaDescriber.fieldJsonSchema(field, state)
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
  private static fieldJsonSchema(
    field: FieldType<unknown>,
    state: JsonSchemaState,
  ): JsonSchema {
    if (field instanceof NumberField) {
      return {
        /**
         * Integer or floating number type
         */
        type: field.whole ? 'integer' : 'number',
        /**
         * Smallest allowed number
         */
        minimum: field.min,
        /**
         * Largest allowed number
         */
        maximum: field.max,
      }
    }

    if (field instanceof QuantizedField) {
      return {
        /**
         * Quantised float type
         */
        type: 'number',
        /**
         * Bottom of range
         */
        minimum: field.min,
        /**
         * Top of range
         */
        maximum: field.max,
      }
    }

    if (field instanceof BigIntField) {
      return {
        /**
         * Decimal string representation
         */
        type: 'string',
        /**
         * Signed or unsigned integer text pattern
         */
        pattern: field.kind === 'int64' ? '^-?[0-9]+$' : '^[0-9]+$',
      }
    }

    if (field instanceof BooleanField) {
      return {
        /**
         * Boolean type
         */
        type: 'boolean',
      }
    }

    if (field instanceof TextField) {
      return {
        /**
         * String type
         */
        type: 'string',
        ...(field.min > 0 ? { minLength: field.min } : {}),
        ...(field.max !== null ? { maxLength: field.max } : {}),
        ...(field.format !== null
          ? SchemaDescriber.textFormatSchema(field.format)
          : {}),
        ...(field.pattern !== null ? { pattern: field.pattern.source } : {}),
      }
    }

    if (field instanceof UuidField) {
      return {
        /**
         * String type
         */
        type: 'string',
        /**
         * UUID format
         */
        format: 'uuid',
      }
    }

    if (FlagsField.is(field)) {
      const properties: Record<string, JsonSchema> = {}
      for (const name of field.names) {
        properties[name] = {
          /**
           * Boolean flag value
           */
          type: 'boolean',
        }
      }

      return {
        /**
         * Object type
         */
        type: 'object',
        /**
         * Flag properties
         */
        properties,
        /**
         * Required flag names
         */
        required: [...field.names],
        /**
         * Forbids undeclared flags
         */
        additionalProperties: false,
      }
    }

    if (field instanceof DateField) {
      return {
        /**
         * String type
         */
        type: 'string',
        /**
         * ISO 8601 timestamp format
         */
        format: 'date-time',
      }
    }

    if (field instanceof BytesField) {
      return {
        /**
         * Base64 string type
         */
        type: 'string',
        /**
         * Base64 encoding
         */
        contentEncoding: 'base64',
      }
    }

    if (ChoiceField.is(field)) {
      return {
        /**
         * String choice type
         */
        type: 'string',
        /**
         * Allowed values
         */
        enum: [...field.names],
      }
    }

    if (field instanceof LiteralField) {
      return {
        /**
         * Exact value constraint
         */
        const: field.value as LiteralValue,
      }
    }

    if (field instanceof OptionalField) {
      return {
        /**
         * Inner schema or null
         */
        anyOf: [
          SchemaDescriber.fieldJsonSchema(field.inner, state),
          {
            /**
             * Null option
             */
            type: 'null',
          },
        ],
      }
    }

    if (FallbackField.is(field)) {
      const inner = SchemaDescriber.fieldJsonSchema(field.inner, state)
      const fallback = SchemaDescriber.jsonDefault(field.value)
      return fallback === undefined ? inner : { ...inner, default: fallback }
    }

    if (TransformField.is(field)) {
      return SchemaDescriber.fieldJsonSchema(field.inner, state)
    }

    if (field instanceof ListField) {
      return {
        /**
         * Array type
         */
        type: 'array',
        /**
         * Item schema
         */
        items: SchemaDescriber.fieldJsonSchema(field.item, state),
        ...(field.min > 0 ? { minItems: field.min } : {}),
        ...(field.max !== null ? { maxItems: field.max } : {}),
      }
    }

    if (field instanceof SetField) {
      return {
        /**
         * Array type
         */
        type: 'array',
        /**
         * Item schema
         */
        items: SchemaDescriber.fieldJsonSchema(field.item, state),
        /**
         * Every item must be unique
         */
        uniqueItems: true,
        ...(field.min > 0 ? { minItems: field.min } : {}),
        ...(field.max !== null ? { maxItems: field.max } : {}),
      }
    }

    if (TupleField.is(field)) {
      return {
        /**
         * Array type
         */
        type: 'array',
        /**
         * Positional schemas
         */
        prefixItems: field.items.map((item: FieldType<unknown>): JsonSchema =>
          SchemaDescriber.fieldJsonSchema(item, state),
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
      }
    }

    if (field instanceof MapField) {
      return {
        /**
         * Object map type
         */
        type: 'object',
        /**
         * Value schema for every entry
         */
        additionalProperties: SchemaDescriber.fieldJsonSchema(
          field.value,
          state,
        ),
        ...(field.min > 0 ? { minProperties: field.min } : {}),
        ...(field.max !== null ? { maxProperties: field.max } : {}),
      }
    }

    if (field instanceof UnionField) {
      return {
        /**
         * Union member schemas
         */
        anyOf: field.members.map((member: FieldType<unknown>): JsonSchema =>
          SchemaDescriber.fieldJsonSchema(member, state),
        ),
      }
    }

    if (DiscriminatedField.is(field)) {
      return {
        /**
         * Tagged variant schemas
         */
        oneOf: field.entries.map((entry: DiscriminatedEntry): JsonSchema => {
          const variantSchema = entry.type.schema
          const activeName = state.visiting.get(variantSchema)
          if (activeName !== undefined) {
            state.referenced.add(variantSchema)
            return {
              /**
               * Reference to recursive definition
               */
              $ref: `#/$defs/${activeName}`,
            }
          }

          const rawName = SchemaDescriber.typeName(entry.type)
          const defName =
            rawName in state.defs || rawName === 'Root'
              ? `${rawName}_${String(++state.nextId)}`
              : rawName
          state.visiting.set(variantSchema, defName)
          const built = SchemaDescriber.objectSchema(variantSchema, state)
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
              [field.tag]: {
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
            required: [field.tag, ...built.required],
            /**
             * Forbids undeclared properties
             */
            additionalProperties: false,
          }

          if (state.referenced.has(variantSchema)) {
            state.defs[defName] = tagged
            return {
              /**
               * Reference to hoisted recursive definition
               */
              $ref: `#/$defs/${defName}`,
            }
          }

          return tagged
        }),
      }
    }

    if (field instanceof NestedField) {
      const nestedSchema = field.type.schema
      const activeName = state.visiting.get(nestedSchema)
      if (activeName !== undefined) {
        state.referenced.add(nestedSchema)
        return {
          /**
           * Reference to recursive definition
           */
          $ref: `#/$defs/${activeName}`,
        }
      }

      const rawName = SchemaDescriber.typeName(field.type)
      const defName =
        rawName in state.defs || rawName === 'Root'
          ? `${rawName}_${String(++state.nextId)}`
          : rawName
      state.visiting.set(nestedSchema, defName)
      const built = SchemaDescriber.objectSchema(nestedSchema, state)
      state.visiting.delete(nestedSchema)

      if (state.referenced.has(nestedSchema)) {
        state.defs[defName] = built
        return {
          /**
           * Reference to hoisted recursive definition
           */
          $ref: `#/$defs/${defName}`,
        }
      }

      return built
    }

    return {}
  }

  /**
   * Produces a JSON-safe default value, or undefined for non-JSON defaults
   * @param value field default value
   */
  private static jsonDefault(value: unknown): unknown {
    if (
      value === null ||
      typeof value === 'boolean' ||
      typeof value === 'number' ||
      typeof value === 'string'
    ) {
      return value
    }

    if (typeof value === 'bigint') return value.toString()
    if (value instanceof Uint8Array) return TreeShape.toBase64(value)
    if (value instanceof Date) return value.toISOString()
    if (value instanceof Set) {
      return Array.from(
        value as ReadonlySet<unknown>,
        (item: unknown): unknown => SchemaDescriber.jsonDefault(item),
      )
    }

    if (Array.isArray(value)) {
      return (value as readonly unknown[]).map((item: unknown): unknown =>
        SchemaDescriber.jsonDefault(item),
      )
    }

    return undefined
  }

  /**
   * Standard JSON Schema format or pattern for a built-in string format
   * @param format built-in text format name
   */
  private static textFormatSchema(format: TextFormat): Partial<JsonSchema> {
    switch (format) {
      case 'uuid':
        return {
          /**
           * UUID format
           */
          format: 'uuid',
        }
      case 'email':
        return {
          /**
           * Email format
           */
          format: 'email',
        }
      case 'url':
        return {
          /**
           * URI format
           */
          format: 'uri',
        }
      case 'ip':
        return {
          /**
           * IP address format
           */
          format: 'ip',
        }
      case 'hex':
        return {
          /**
           * Hexadecimal characters pattern
           */
          pattern: '^[0-9a-fA-F]+$',
        }
      case 'alphanumeric':
        return {
          /**
           * ASCII letters and digits pattern
           */
          pattern: '^[0-9a-zA-Z]+$',
        }
    }
  }

  /**
   * Readable class name for a packet constructor
   * @param type packet class
   */
  private static typeName(type: SchemaType<unknown>): string {
    const candidate: unknown = type
    if (typeof candidate === 'function' && candidate.name.length > 0) {
      return candidate.name
    }

    return 'Packet'
  }
}

Schema.registerDescriber({
  /**
   * Produces a structured description of a schema
   * @param schema schema to inspect
   */
  describeSchema: (schema: Schema): SchemaDescription =>
    SchemaDescriber.describeSchema(schema),
  /**
   * Produces a JSON Schema object for a schema
   * @param schema schema to convert
   */
  toJsonSchema: (schema: Schema): JsonSchemaObject =>
    SchemaDescriber.toJsonSchema(schema),
})
