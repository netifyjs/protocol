/**
 * The names a client can ask for in its upgrade
 */
export const Subprotocol = {
  /**
   * Binary messages in protocol 1.6
   */
  GP_BINARY_V16: 'GpBinaryV16',

  /**
   * Binary messages in protocol 1.8
   */
  GP_BINARY_V18: 'GpBinaryV18',

  /**
   * Text messages from the JavaScript SDK
   */
  JSON: 'Json',
} as const

/**
 * One of the subprotocol names
 */
export type SubprotocolName = (typeof Subprotocol)[keyof typeof Subprotocol]
