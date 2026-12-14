import type { TextFormat } from '../format/index.ts'
import type { PrefixSize } from '../prefix/index.ts'

/**
 * Limits on a text field
 */
export type TextOptions = {
  /**
   * Fewest characters allowed
   */
  readonly min?: number

  /**
   * Most characters allowed
   */
  readonly max?: number

  /**
   * Shape the whole text has to match
   */
  readonly pattern?: RegExp

  /**
   * Built-in linear-time format check
   */
  readonly format?: TextFormat

  /**
   * Restricts text to ASCII code points
   */
  readonly ascii?: boolean

  /**
   * Rejects C0, DEL and C1 control characters
   */
  readonly noControl?: boolean

  /**
   * Bytes in its length on binary wires, 2 by default
   */
  readonly prefix?: PrefixSize
}
