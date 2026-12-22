import type { XmlByteBound } from '../bound/index.ts'
import type { XmlByteWriter } from '../encoder/index.ts'

/**
 * Compiled direct byte bound and writer pair
 */
export type XmlFastBytes = {
  /**
   * Constant upper bound in bytes for fixed-size schemas, or -1
   */
  readonly fixedBound: number

  /**
   * Upper bound on bytes the frame takes, or -1
   */
  readonly bound: XmlByteBound

  /**
   * Writes the XML frame straight into bytes, or -1
   */
  readonly write: XmlByteWriter
}
