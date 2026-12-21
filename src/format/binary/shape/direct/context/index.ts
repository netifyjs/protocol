import type { Nesting } from '../../../../nesting/index.ts'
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
   * Packets nested inside
   */
  readonly nesting: Nesting

  /**
   * Characters of source written so far
   */
  written: number

  /**
   * Characters of source before nested packets move to helpers
   */
  readonly budget: number
}
