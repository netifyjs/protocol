import type { Schema } from '../../schema/index.ts'
import type { JsonSchema } from '../json/index.ts'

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
