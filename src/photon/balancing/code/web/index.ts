/**
 * Bits that steer forwarding to a web service
 */
export const WebFlag = {
  /**
   * Forward the operation
   */
  HTTP_FORWARD: 0x01,

  /**
   * Attach the authentication cookie
   */
  SEND_AUTH_COOKIE: 0x02,

  /**
   * Wait for the web service to answer
   */
  SEND_SYNC: 0x04,

  /**
   * Attach the serialised room state
   */
  SEND_STATE: 0x08,
} as const

/**
 * One of the web flag bits
 */
export type WebFlagId = (typeof WebFlag)[keyof typeof WebFlag]
