/**
 * Event codes the servers send
 */
export const EventCode = {
  /**
   * Somebody entered the room
   */
  JOIN: 255,

  /**
   * Somebody left the room or went inactive
   */
  LEAVE: 254,

  /**
   * Room or actor properties changed
   */
  PROPERTIES_CHANGED: 253,

  /**
   * Old Hive disconnect notice
   */
  DISCONNECT: 252,

  /**
   * A warning from the server in words
   */
  ERROR_INFO: 251,

  /**
   * Cached events that follow belong to another slice
   */
  CACHE_SLICE_CHANGED: 250,

  /**
   * A cache slice was thrown away
   */
  CACHE_SLICE_PURGED: 249,

  /**
   * Full room list of a lobby
   */
  GAME_LIST: 230,

  /**
   * Rooms that changed since the last list
   */
  GAME_LIST_UPDATE: 229,

  /**
   * Place in the matchmaking queue
   */
  QUEUE_STATE: 228,

  /**
   * A match was found
   */
  MATCH: 227,

  /**
   * Player and room counts of the application
   */
  APP_STATS: 226,

  /**
   * A Game Server is about to go away
   */
  GAME_SERVER_OFFLINE: 225,

  /**
   * Player and room counts per lobby
   */
  LOBBY_STATS: 224,

  /**
   * A renewed token
   */
  AUTH_EVENT: 223,

  /**
   * Old cloud node notice
   */
  AZURE_NODE_INFO: 210,
} as const

/**
 * One of the event codes
 */
export type EventCodeId = (typeof EventCode)[keyof typeof EventCode]

/**
 * Limits on the event codes a client may raise
 */
export const EventRange = {
  /**
   * Highest code free for games
   */
  LAST_CUSTOM: 199,

  /**
   * Highest code a client may raise
   */
  LAST_RAISABLE: 240,
} as const
