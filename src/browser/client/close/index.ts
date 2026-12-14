/**
 * Minimal close event shape received from a WebSocket
 */
export type BrowserCloseEvent = {
  /**
   * WebSocket close status code
   */
  readonly code?: number

  /**
   * WebSocket close reason text
   */
  readonly reason?: string
}
