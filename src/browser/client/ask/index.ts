/**
 * Per-call options for ProtocolClient.ask
 */
export type BrowserAskOptions = {
  /**
   * Timeout in ms before this request rejects
   */
  readonly timeout?: number

  /**
   * Signal cancelling this request early
   */
  readonly signal?: AbortSignal
}
