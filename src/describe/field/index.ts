import type { FieldKind } from '../../field/base/index.ts'
import type { LiteralValue } from '../../field/literal/index.ts'
import type { SchemaDescription } from '../schema/index.ts'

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
