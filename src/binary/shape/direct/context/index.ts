/**
 * Shared state while compiling a direct byte reader or writer
 */
export type DirectContext = {
  /**
   * Whether multi-byte numbers are little endian
   */
  readonly little: boolean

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
   * Characters of source written so far
   */
  written: number

  /**
   * Characters of source before nested packets move to helpers
   */
  readonly budget: number
}
