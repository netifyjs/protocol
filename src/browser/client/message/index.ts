/**
 * Minimal message event shape received from a WebSocket
 */
export type BrowserMessageEvent = {
  /**
   * Inbound message payload
   */
  readonly data: unknown
}
