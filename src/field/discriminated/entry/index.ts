import type { SchemaType } from '../../../schema/index.ts'

/**
 * One resolved variant of a discriminated field
 */
export type DiscriminatedEntry = {
  /**
   * Wire tag name on text and MessagePack wires
   */
  readonly name: string

  /**
   * Wire index on binary wires
   */
  readonly index: number

  /**
   * Packet class for this variant
   */
  readonly type: SchemaType<object>
}
