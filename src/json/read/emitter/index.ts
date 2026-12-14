import type { FieldType } from '../../../field/base/index.ts'
import type { JsonReadContext } from '../context/index.ts'

/**
 * Emits read statements for one JSON field value, or null
 */
export type ReadEmitter = (
  field: FieldType<unknown>,
  value: string,
  tag: string,
  container: 'object' | 'array',
  context: JsonReadContext,
) => string | null
