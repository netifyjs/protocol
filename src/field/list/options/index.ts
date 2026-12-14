import type { PrefixSize } from '../../text/prefix/index.ts'

/**
 * Limits on a list
 */
export type ListOptions = {
  /**
   * Fewest items allowed
   */
  readonly min?: number

  /**
   * Most items allowed
   */
  readonly max?: number

  /**
   * Bytes in its count on binary wires, 2 by default
   */
  readonly prefix?: PrefixSize
}
