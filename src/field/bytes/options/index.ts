import type { PrefixSize } from '../../text/prefix/index.ts'

/**
 * Limits on a bytes field
 */
export type BytesOptions = {
  /**
   * Exact byte length with no length prefix on binary wires
   */
  readonly length?: number

  /**
   * Fewest bytes allowed
   */
  readonly min?: number

  /**
   * Most bytes allowed
   */
  readonly max?: number

  /**
   * Bytes in its length on binary wires, 2 by default, or 0 for the rest of the packet
   */
  readonly prefix?: PrefixSize | 0
}
