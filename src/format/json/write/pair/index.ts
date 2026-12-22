import type { ByteBound } from '../bound/index.ts'
import type { ByteWriter } from '../writer/index.ts'

/**
 * Compiled direct byte bound and writer pair
 */
export type FastBytes = {
  /**
   * Constant upper bound in bytes for fixed-size schemas, or -1
   */
  readonly fixedBound: number

  /**
   * Upper bound on bytes the frame takes, or -1
   */
  readonly bound: ByteBound

  /**
   * Writes the JSON frame straight into bytes, or -1
   */
  readonly write: ByteWriter
}
