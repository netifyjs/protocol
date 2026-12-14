import type { FieldType } from '../../field/base/index.ts'
import type { FallbackField } from '../../field/fallback/index.ts'
import type { Fields } from '../fields/index.ts'

/**
 * Names of fields that carry a default
 */
type Defaulted<F extends Fields> = {
  [K in keyof F]: F[K] extends FallbackField<unknown> ? K : never
}[keyof F]

/**
 * Values accepted by a packet constructor with defaulted fields optional
 */
export type Input<F extends Fields> = {
  readonly [
    K in keyof F as K extends Defaulted<F> ? never : K
  ]: F[K] extends FieldType<infer T> ? T : never
} & {
  readonly [K in Defaulted<F>]?: F[K] extends FieldType<infer T> ? T : never
}
