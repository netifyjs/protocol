import type {
  JsonSchemaObject,
  SchemaDescription,
} from '../../describe/index.ts'
import type { Schema } from '../layout/index.ts'

/**
 * Introspection hooks registered by the describe module
 */
export type SchemaDescriberHooks = {
  /**
   * Produces a structured description of a schema
   * @param schema schema to inspect
   */
  describeSchema(schema: Schema): SchemaDescription

  /**
   * Produces a JSON Schema object for a schema
   * @param schema schema to convert
   */
  toJsonSchema(schema: Schema): JsonSchemaObject
}
