/**
 * Optional RPC settings stored on a browser protocol
 */
export type BrowserRpcOptions = {
  /**
   * Default timeout in milliseconds for unanswered requests
   */
  readonly timeout?: number

  /**
   * Maximum concurrent in-flight requests
   */
  readonly maxPending?: number

  /**
   * Largest inner request body allowed in bytes
   */
  readonly maxBody?: number
}
