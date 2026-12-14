/**
 * Default settings for request and reply RPC on a protocol
 */
export type RpcOptions = {
  /**
   * Default time in ms before an unanswered request rejects, 5000 by default
   */
  readonly timeout?: number

  /**
   * Most concurrent in-flight requests per session, 1024 by default
   */
  readonly maxPending?: number

  /**
   * Largest encoded request body allowed in bytes
   */
  readonly maxBody?: number

  /**
   * Whether uncaught handler error messages are sent to the peer, true by default
   */
  readonly exposeErrors?: boolean
}
