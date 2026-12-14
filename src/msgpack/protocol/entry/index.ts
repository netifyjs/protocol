import type { InvalidOptions } from '../../../invalid/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import type { TreeShape } from '../../../tree/index.ts'
import type { MessagePackShape } from '../../shape/codec/index.ts'

/**
 * One packet the MessagePack protocol knows
 */
export type MessagePackEntry = {
  /**
   * Its name on the wire
   */
  readonly name: string

  /**
   * Its packet class
   */
  readonly type: SchemaType<object>

  /**
   * Per-packet invalid handling override, or null
   */
  readonly invalid: InvalidOptions | null

  /**
   * Its name pre-encoded as a MessagePack fixstr, or null
   */
  readonly nameBytes: Uint8Array | null

  /**
   * Pre-encoded fixmap header, type key and name bytes, or null
   */
  readonly prefixBytes: Uint8Array | null

  /**
   * Its schema as plain value steps
   */
  readonly shape: TreeShape<object>

  /**
   * Compiled direct MessagePack codec, or null
   */
  readonly fast: MessagePackShape<object> | null
}
