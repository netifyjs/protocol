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
  readonly helperNames: Map<
    unknown,
    { readonly bound: string; readonly write: string }
  >

  /**
   * Counter for unique helper names
   */
  nextHelper: number

  /**
   * Counter for unique static byte chunk names
   */
  nextChunk: number
}
