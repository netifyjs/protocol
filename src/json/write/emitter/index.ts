import type { FieldType } from '../../../field/base/index.ts'
import type { JsonWriteContext } from '../context/index.ts'
import type { WritePlan } from '../plan/index.ts'

/**
 * Emits bound and write plans for one JSON field value, or null
 */
export type WriteEmitter = (
  field: FieldType<unknown>,
  value: string,
  tag: string,
  sizeVar: string,
  failReturn: string,
  context: JsonWriteContext,
) => WritePlan | null
