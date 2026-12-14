/**
 * Single-slot wire value cached between sizing and writing a transformed field
 */
export type WireCache = {
  /**
   * Whether a validated wire value is waiting
   */
  has: boolean

  /**
   * Input value the cached wire form belongs to
   */
  input: unknown

  /**
   * Validated wire value for the input
   */
  wire: unknown
}
