import type { JsonSchema } from '../json/index.ts'

/**
 * Top-level JSON Schema object generated from a packet schema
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
