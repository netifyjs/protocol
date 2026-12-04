/**
 * Where a client is in its connection flow, numbered in declaration order
 */
export const ClientState = {
  /**
   * Nothing happened yet
   */
  PEER_CREATED: 0,

  /**
   * Waiting for an authenticate response
   */
  AUTHENTICATING: 1,

  /**
   * Authenticated
   */
  AUTHENTICATED: 2,

  /**
   * Entering a lobby
   */
  JOINING_LOBBY: 3,

  /**
   * In a lobby on the Master
   */
  JOINED_LOBBY: 4,

  /**
   * Leaving the Master for a Game Server
   */
  DISCONNECTING_FROM_MASTER_SERVER: 5,

  /**
   * Connecting to a Game Server
   */
  CONNECTING_TO_GAME_SERVER: 6,

  /**
   * Connected to a Game Server
   */
  CONNECTED_TO_GAME_SERVER: 7,

  /**
   * Entering a room
   */
  JOINING: 8,

  /**
   * In a room
   */
  JOINED: 9,

  /**
   * Leaving a room
   */
  LEAVING: 10,

  /**
   * Leaving the Game Server for the Master
   */
  DISCONNECTING_FROM_GAME_SERVER: 11,

  /**
   * Connecting to the Master
   */
  CONNECTING_TO_MASTER_SERVER: 12,

  /**
   * Hanging up
   */
  DISCONNECTING: 13,

  /**
   * Not connected
   */
  DISCONNECTED: 14,

  /**
   * On the Master, outside any lobby
   */
  CONNECTED_TO_MASTER_SERVER: 15,

  /**
   * Connecting to the Name Server
   */
  CONNECTING_TO_NAME_SERVER: 16,

  /**
   * Connected to the Name Server
   */
  CONNECTED_TO_NAME_SERVER: 17,

  /**
   * Leaving the Name Server for the Master
   */
  DISCONNECTING_FROM_NAME_SERVER: 18,

  /**
   * Retrying the Name Server over secure WebSocket
   */
  CONNECT_WITH_FALLBACK_PROTOCOL: 19,
} as const

/**
 * One of the client states
 */
export type ClientStateId = (typeof ClientState)[keyof typeof ClientState]
