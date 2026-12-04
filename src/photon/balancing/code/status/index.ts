/**
 * Status numbers a client library reports
 */
export const StatusCode = {
  /**
   * Connecting was refused for security reasons
   */
  SECURITY_EXCEPTION_ON_CONNECT: 1022,

  /**
   * Connecting failed
   */
  EXCEPTION_ON_CONNECT: 1023,

  /**
   * Connected
   */
  CONNECT: 1024,

  /**
   * Disconnected
   */
  DISCONNECT: 1025,

  /**
   * Something broke on the connection
   */
  EXCEPTION: 1026,

  /**
   * A send failed
   */
  SEND_ERROR: 1030,

  /**
   * A receive failed
   */
  EXCEPTION_ON_RECEIVE: 1039,

  /**
   * The client gave up waiting
   */
  TIMEOUT_DISCONNECT: 1040,

  /**
   * The server gave up waiting
   */
  DISCONNECT_BY_SERVER_TIMEOUT: 1041,

  /**
   * The server is full
   */
  DISCONNECT_BY_SERVER_USER_LIMIT: 1042,

  /**
   * The server's game logic hung up
   */
  DISCONNECT_BY_SERVER_LOGIC: 1043,

  /**
   * The server hung up without a reason
   */
  DISCONNECT_BY_SERVER_REASON_UNKNOWN: 1044,

  /**
   * Keys are exchanged
   */
  ENCRYPTION_ESTABLISHED: 1048,

  /**
   * The key exchange failed
   */
  ENCRYPTION_FAILED_TO_ESTABLISH: 1049,

  /**
   * The address made no sense
   */
  SERVER_ADDRESS_INVALID: 1050,

  /**
   * The host name didn't resolve
   */
  DNS_EXCEPTION_ON_CONNECT: 1051,
} as const

/**
 * One of the status numbers
 */
export type StatusCodeId = (typeof StatusCode)[keyof typeof StatusCode]
