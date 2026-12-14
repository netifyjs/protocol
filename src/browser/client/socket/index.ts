/**
 * Structural contract matching standard browser WebSocket instances
 */
export type BrowserSocket = {
  /**
   * Controls binary message payload type
   */
  binaryType: string

  /**
   * Current socket lifecycle state
   */
  readonly readyState: number

  /**
   * Sends a text or binary message
   * @param data encoded wire payload
   */
  send(data: string | Uint8Array): void

  /**
   * Closes the underlying socket
   * @param code optional WebSocket close status code
   * @param reason optional close reason text
   */
  close(code?: number, reason?: string): void

  /**
   * Open lifecycle handler
   */
  onopen: ((event: never) => void) | null

  /**
   * Inbound message handler
   */
  onmessage: ((event: never) => void) | null

  /**
   * Socket error handler
   */
  onerror: ((event: never) => void) | null

  /**
   * Close lifecycle handler
   */
  onclose: ((event: never) => void) | null
}
