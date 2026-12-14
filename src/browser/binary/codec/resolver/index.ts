import type { SchemaType } from '../../../../schema/index.ts'
import type { BinaryUnit } from '../unit/index.ts'

/**
 * Resolves a compiled binary shape for a nested schema
 */
export type ShapeResolver = (type: SchemaType<unknown>) => BinaryUnit<unknown>
