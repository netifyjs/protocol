/**
 * Handshake versions and optional features offered by the browser client
 */
export type BrowserHandshakeOptions = {
  /**
   * Protocol versions supported by the client
   */
  readonly versions: readonly number[]

  /**
   * Optional feature flags offered to the server
   */
  readonly features?: readonly string[]
}
