import type { Nesting } from '../../../nesting/index.ts'
import type { TreeFields } from '../../../tree/index.ts'

/**
 * Shared state while compiling a JSON byte reader
 */
export type JsonReadContext = {
  /**
   * Compiled function parameter names
   */
  readonly parameters: string[]

  /**
   * Compiled function parameter values
   */
  readonly values: unknown[]

  /**
   * Plain readers for values with no byte reader
   */
  readonly fields: TreeFields

  /**
   * Packets nested inside
   */
  readonly nesting: Nesting
}
