import type { Stash } from '../../../stash/index.ts'
import type { Nesting } from '../../../nesting/index.ts'
import type { TreeFields } from '../../../tree/index.ts'

/**
 * Shared state while compiling a JSON byte writer
 */
export type JsonWriteContext = {
  /**
   * Bound function parameter names
   */
  readonly boundParameters: string[]

  /**
   * Bound function parameter values
   */
  readonly boundValues: unknown[]

  /**
   * Bound helper declarations for nested schemas
   */
  readonly boundHelpers: string[]

  /**
   * Write function parameter names
   */
  readonly writeParameters: string[]

  /**
   * Write function parameter values
   */
  readonly writeValues: unknown[]

  /**
   * Counter for unique static byte chunk names
   */
  nextChunk: number

  /**
   * Plain writers for values with no byte writer
   */
  readonly fields: TreeFields

  /**
   * Packets nested inside
   */
  readonly nesting: Nesting

  /**
   * Carries values from the bound to the write
   */
  readonly stash: Stash

  /**
   * Whether any field uses the stash
   */
  stashes: boolean
}
