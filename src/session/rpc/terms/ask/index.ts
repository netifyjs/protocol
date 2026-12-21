/**
 * Per-call overrides for a single RPC request
 */
export type AskOptions = {
  /**
   * Time in ms before this request rejects
   */
  readonly timeout?: number

  /**
   * Signal cancelling this request early
   */
  readonly signal?: AbortSignal
}
