import type { Stash } from '../../../stash/index.ts'
import type { TreeFields } from '../../../tree/index.ts'
import type { WriteHelper } from '../helper/index.ts'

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
   * Write helper declarations for nested schemas
   */
  readonly writeHelpers: string[]

  /**
   * Bound and write helper names by nested schema class
   */
  readonly helperNames: Map<unknown, WriteHelper>

  /**
   * Counter for unique helper names
   */
  nextHelper: number

  /**
   * Counter for unique static byte chunk names
   */
  nextChunk: number

  /**
   * Plain writers for values with no byte writer
   */
  readonly fields: TreeFields

  /**
   * Carries values from the bound to the write
   */
  readonly stash: Stash

  /**
   * Whether any field uses the stash
   */
  stashes: boolean
}
