/**
 * Automatic reconnect configuration for ProtocolClient
 */
export type BrowserReconnectOptions = {
  /**
   * Whether to reconnect after unexpected disconnects, true by default
   */
  readonly enabled?: boolean

  /**
   * Delay in ms before the first reconnect attempt, 250 by default
   */
  readonly initialDelay?: number

  /**
   * Maximum backoff delay in ms between reconnect attempts, 10000 by default
   */
  readonly maxDelay?: number

  /**
   * Maximum consecutive reconnect attempts, 0 for unlimited
   */
  readonly maxAttempts?: number
}
