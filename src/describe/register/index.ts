import { Schema } from '../../schema/index.ts'
import { SchemaDescriber } from '../describer/index.ts'
import type { JsonSchemaObject } from '../object/index.ts'
import type { SchemaDescription } from '../schema/index.ts'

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
