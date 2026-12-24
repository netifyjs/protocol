/**
 * Names of the number fields on an entity
 */
export type NumericField<E> = {
  [K in keyof E]-?: E[K] extends number ? K : never
}[keyof E] &
  string
