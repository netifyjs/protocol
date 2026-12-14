/**
 * Compiled byte-bound and byte-write plan for one XML field
 */
export type XmlWritePlan = {
  /**
   * Fixed upper-bound byte count
   */
  readonly fixed: number

  /**
   * Statements accumulating variable byte bounds
   */
  readonly bound: string[]

  /**
   * Statements validating and writing field bytes
   */
  readonly write: string[]
}
