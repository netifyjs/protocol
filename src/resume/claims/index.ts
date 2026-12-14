/**
 * Verified identifier and rotation nonce extracted from a signed token
 */
export type TokenClaims = {
  /**
   * Verified session identifier
   */
  readonly id: string

  /**
   * Verified rotation nonce
   */
  readonly nonce: string
}
