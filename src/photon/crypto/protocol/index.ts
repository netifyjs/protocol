/**
 * Transport numbers as clients send them
 */
export const ConnectionProtocol = {
  /**
   * Reliable UDP
   */
  UDP: 0,

  /**
   * Plain TCP
   */
  TCP: 1,

  /**
   * WebSocket without TLS
   */
  WEB_SOCKET: 4,

  /**
   * WebSocket over TLS
   */
  WEB_SOCKET_SECURE: 5,
} as const

/**
 * One of the transports
 */
export type ConnectionProtocolId =
  (typeof ConnectionProtocol)[keyof typeof ConnectionProtocol]
