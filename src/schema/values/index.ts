import type { FieldType } from '../../field/base/index.ts'
import type { Fields } from '../fields/index.ts'

/**
 * What a packet holds for some fields
 */
export type Values<F extends Fields> = {
  readonly [K in keyof F]: F[K] extends FieldType<infer T> ? T : never
}
