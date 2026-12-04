/**
 * Ports Photon servers listen on unless told otherwise
 */
export const DefaultPort = {
  /**
   * Name Server over UDP
   */
  UDP_NAME: 5058,

  /**
   * Master over UDP
   */
  UDP_MASTER: 5055,

  /**
   * Game Server over UDP
   */
  UDP_GAME: 5056,

  /**
   * Name Server on the alternative UDP range
   */
  UDP_ALTERNATIVE_NAME: 27000,

  /**
   * Master on the alternative UDP range
   */
  UDP_ALTERNATIVE_MASTER: 27001,

  /**
   * Game Server on the alternative UDP range
   */
  UDP_ALTERNATIVE_GAME: 27002,

  /**
   * Name Server over TCP
   */
  TCP_NAME: 4533,

  /**
   * Master over TCP
   */
  TCP_MASTER: 4530,

  /**
   * Game Server over TCP
   */
  TCP_GAME: 4531,

  /**
   * Name Server over WebSocket
   */
  WEB_SOCKET_NAME: 80,

  /**
   * Name Server over WebSocket, as the documentation has it
   */
  WEB_SOCKET_NAME_DOCUMENTED: 9093,

  /**
   * Master over WebSocket
   */
  WEB_SOCKET_MASTER: 9090,

  /**
   * Game Server over WebSocket
   */
  WEB_SOCKET_GAME: 9091,

  /**
   * Name Server over secure WebSocket
   */
  WEB_SOCKET_SECURE_NAME: 443,

  /**
   * Name Server over secure WebSocket, as the documentation has it
   */
  WEB_SOCKET_SECURE_NAME_DOCUMENTED: 19093,

  /**
   * Master over secure WebSocket
   */
  WEB_SOCKET_SECURE_MASTER: 19090,

  /**
   * Game Server over secure WebSocket
   */
  WEB_SOCKET_SECURE_GAME: 19091,
} as const
