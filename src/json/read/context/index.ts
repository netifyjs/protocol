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
   * Inner helper declarations for nested schemas
   */
  readonly helpers: string[]

  /**
   * Helper function name by nested schema class
   */
  readonly helperNames: Map<unknown, string>

  /**
   * Counter for unique helper names
   */
  nextHelper: number

  /**
   * Plain readers for values with no byte reader
   */
  readonly fields: TreeFields
}
