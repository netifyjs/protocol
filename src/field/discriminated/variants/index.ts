import type { SchemaType } from '../../../schema/index.ts'

/**
 * Mapping of wire tag names to packet classes
 */
export type DiscriminatedVariants = Readonly<Record<string, SchemaType<object>>>
