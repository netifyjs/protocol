/**
 * Why a client ended up disconnected, numbered in declaration order
 */
export const DisconnectCause = {
  /**
   * Still connected, or never was
   */
  NONE: 0,

  /**
   * Connecting failed
   */
  EXCEPTION_ON_CONNECT: 1,

  /**
   * The host name didn't resolve
   */
  DNS_EXCEPTION_ON_CONNECT: 2,

  /**
   * The address made no sense
   */
  SERVER_ADDRESS_INVALID: 3,

  /**
   * Something broke on the connection
   */
  EXCEPTION: 4,

  /**
   * A send failed
   */
  SEND_EXCEPTION: 5,

  /**
   * A receive failed
   */
  RECEIVE_EXCEPTION: 6,

  /**
   * The server gave up waiting
   */
  SERVER_TIMEOUT: 7,

  /**
   * The client gave up waiting
   */
  CLIENT_TIMEOUT: 8,

  /**
   * The server's game logic hung up
   */
  DISCONNECT_BY_SERVER_LOGIC: 9,

  /**
   * The server hung up without a reason
   */
  DISCONNECT_BY_SERVER_REASON_UNKNOWN: 10,

  /**
   * Authentication was refused
   */
  INVALID_AUTHENTICATION: 11,

  /**
   * The authentication service said no
   */
  CUSTOM_AUTHENTICATION_FAILED: 12,

  /**
   * The token ran out
   */
  AUTHENTICATION_TICKET_EXPIRED: 13,

  /**
   * The application is at its player limit
   */
  MAX_CCU_REACHED: 14,

  /**
   * The region isn't available
   */
  INVALID_REGION: 15,

  /**
   * The server refused the operation there and then
   */
  OPERATION_NOT_ALLOWED_IN_CURRENT_STATE: 16,

  /**
   * The game asked to disconnect
   */
  DISCONNECT_BY_CLIENT_LOGIC: 17,

  /**
   * Too many operations
   */
  DISCONNECT_BY_OPERATION_LIMIT: 18,

  /**
   * The server sent a disconnect message
   */
  DISCONNECT_BY_DISCONNECT_MESSAGE: 19,

  /**
   * The game is closing
   */
  APPLICATION_QUIT: 20,
} as const

/**
 * One of the disconnect causes
 */
export type DisconnectCauseId =
  (typeof DisconnectCause)[keyof typeof DisconnectCause]
