import type { SchemaType } from '../../../schema/index.ts'
import type { BinaryUnit } from '../unit/index.ts'

/**
 * Resolves a nested schema into its compiled binary shape
 */
export type BinaryResolver = (type: SchemaType<unknown>) => BinaryUnit<unknown>
