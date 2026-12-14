import type { PrefixSize } from '../../text/prefix/index.ts'

/**
 * Limits on a free-form JSON field
 */
export type JsonLimits = {
  /**
   * Deepest nesting of lists and objects, 16 by default
   */
  readonly depth?: number

  /**
   * Bytes in its length on binary wires, 2 by default
   */
  readonly prefix?: PrefixSize
}
