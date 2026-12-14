import type { LiteralValue } from '../../field/literal/index.ts'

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
