import type { FieldDescription } from '../field/index.ts'

/**
 * Introspection map of field names to descriptions
 */
export type SchemaDescription = Readonly<Record<string, FieldDescription>>
