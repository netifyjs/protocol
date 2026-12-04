/**
 * Return codes for refused authentication and encryption
 */
export const AuthErrorCode = {
  /**
   * The request itself is malformed
   */
  OPERATION_INVALID: -2,

  /**
   * Nothing went wrong
   */
  OK: 0,

  /**
   * Token or credentials are missing or unreadable
   */
  INVALID_AUTHENTICATION: 32767,

  /**
   * Token is past its expiry
   */
  AUTHENTICATION_TOKEN_EXPIRED: 32753,

  /**
   * Encryption data in the token is unusable
   */
  INVALID_ENCRYPTION_PARAMETERS: 32741,
} as const
