/**
 * Pending RPC request waiting for a reply
 */
export type PendingCall = {
  /**
   * Resolves with the decoded reply packet
   */
  readonly resolve: (value: unknown) => void

  /**
   * Rejects with an error
   */
  readonly reject: (reason: Error) => void

  /**
   * Monotonic expiration timestamp in ms
   */
  readonly deadline: number

  /**
   * Optional caller abort signal
   */
  readonly signal: AbortSignal | null

  /**
   * Bound abort listener attached to signal, or null
   */
  readonly onAbort: (() => void) | null
}
