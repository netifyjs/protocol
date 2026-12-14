/**
 * Bound and write code plan for one JSON field value
 */
export type WritePlan = {
  /**
   * Fixed byte contribution added to the size bound
   */
  readonly fixed: number

  /**
   * Dynamic size bound statements
   */
  readonly bound: string[]

  /**
   * Direct byte writing statements
   */
  readonly write: string[]
}
