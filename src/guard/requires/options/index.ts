/**
 * Version or feature terms a route demands before running
 */
export type RequiresOptions = {
  /**
   * Minimum negotiated protocol version
   */
  readonly version?: number

  /**
   * Single negotiated feature required by the route
   */
  readonly feature?: string

  /**
   * Negotiated features required by the route
   */
  readonly features?: readonly string[]

  /**
   * Custom refusal reason passed to Blocked
   */
  readonly reason?: string
}
