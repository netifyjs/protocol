/**
 * Pending RPC request callbacks waiting on a reply
 */
export type PendingCall = {
  /**
   * Resolves the caller with the decoded reply packet
   * @param value decoded reply packet
   */
  readonly resolve: (value: unknown) => void

  /**
   * Rejects the caller with an error
   * @param error why the request failed
   */
  readonly reject: (error: Error) => void

  /**
   * Monotonic expiry timestamp in ms
   */
  readonly deadline: number

  /**
   * Caller abort signal, or null
   */
  readonly signal: AbortSignal | null

  /**
   * Bound abort listener attached to signal, or null
   */
  readonly onAbort: (() => void) | null
}
