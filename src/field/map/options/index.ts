import type { PrefixSize } from '../../text/prefix/index.ts'

/**
 * Limits on a map
 */
export type MapOptions = {
  /**
   * Fewest entries allowed
   */
  readonly min?: number

  /**
   * Most entries allowed
   */
  readonly max?: number

  /**
   * Bytes in its count on binary wires, 2 by default
   */
  readonly prefix?: PrefixSize
}
