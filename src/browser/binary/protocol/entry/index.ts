import type { SchemaType } from '../../../../schema/index.ts'
import type { BrowserBinaryShape } from '../../codec/shape/index.ts'

/**
 * One packet registered on a binary browser protocol
 */
export type BinaryEntry = {
  /**
   * Wire opcode number
   */
  readonly opcode: number

  /**
   * Packet class
   */
  readonly type: SchemaType<object>

  /**
   * Compiled browser binary shape
   */
  readonly shape: BrowserBinaryShape<object>
}
