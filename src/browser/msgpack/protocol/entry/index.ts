import type { SchemaType } from '../../../../schema/index.ts'
import type { TreeShape } from '../../../../tree/index.ts'

/**
 * One packet registered on a browser MessagePack protocol
 */
export type MessagePackEntry = {
  /**
   * Wire tag name
   */
  readonly name: string

  /**
   * Packet class
   */
  readonly type: SchemaType<object>

  /**
   * Compiled tree shape
   */
  readonly shape: TreeShape<object>
}
