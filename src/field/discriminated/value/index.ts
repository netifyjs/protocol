import type { SchemaType } from '../../../schema/index.ts'
import type { DiscriminatedVariants } from '../variants/index.ts'

/**
 * Packet instance union for a discriminated field's variants
 */
export type DiscriminatedValue<V extends DiscriminatedVariants> =
  V[keyof V] extends SchemaType<infer P> ? P : never
