/**
 * RPC limits a client starts from
 */
export type ClientRpcTerms = {
  /**
   * Time to wait for a reply in milliseconds
   */
  readonly timeout?: number

  /**
   * Most requests in flight at once
   */
  readonly maxPending?: number

  /**
   * Largest request body in bytes, or null
   */
  readonly maxBody?: number | null
}
