/**
 * What the second byte of a message says it holds
 */
export const MessageType = {
  /**
   * A client introduces itself
   */
  INIT: 0,

  /**
   * The server takes the connection
   */
  INIT_RESPONSE: 1,

  /**
   * An operation request
   */
  OPERATION: 2,

  /**
   * An operation response
   */
  OPERATION_RESPONSE: 3,

  /**
   * An event
   */
  EVENT: 4,

  /**
   * The server's reason for hanging up
   */
  DISCONNECT: 5,

  /**
   * A request the library sends for itself
   */
  INTERNAL_REQUEST: 6,

  /**
   * The answer to an internal request
   */
  INTERNAL_RESPONSE: 7,

  /**
   * One typed value
   */
  MESSAGE: 8,

  /**
   * Bytes carried as they are
   */
  RAW_MESSAGE: 9,
} as const

/**
 * One of the message types
 */
export type MessageTypeId = (typeof MessageType)[keyof typeof MessageType]
