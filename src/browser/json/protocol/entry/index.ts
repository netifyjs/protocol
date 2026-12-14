import type { SchemaType } from '../../../../schema/index.ts'
import type { TreeShape } from '../../../../tree/index.ts'

/**
 * One packet registered on a browser JSON protocol
 */
export type JsonEntry = {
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
