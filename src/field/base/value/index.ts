import type { FieldType } from '../type/index.ts'

/**
 * The value type a field holds
 */
export type FieldValue<F> = F extends FieldType<infer T> ? T : never
