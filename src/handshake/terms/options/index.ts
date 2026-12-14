/**
 * Versions and features one end speaks
 */
export type HandshakeOptions = {
  /**
   * Newest version it speaks
   */
  readonly version: number

  /**
   * Oldest version it still speaks, the newest by default
   */
  readonly oldest?: number

  /**
   * Optional extras it supports
   */
  readonly features?: readonly string[]
}
