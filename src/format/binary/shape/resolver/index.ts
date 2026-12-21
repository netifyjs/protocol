import type { SchemaType } from '../../../../schema/index.ts'
import type { SizedUnit } from '../unit/index.ts'

/**
 * Resolves a nested schema into its compiled binary shape
 */
export type ShapeResolver = (type: SchemaType<unknown>) => SizedUnit<unknown>
