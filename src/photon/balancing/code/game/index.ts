/**
 * Byte keys of the well-known room properties
 */
export const GameProperty = {
  /**
   * Player limit as a byte
   */
  MAX_PLAYERS: 255,

  /**
   * Whether lobbies list the room
   */
  IS_VISIBLE: 254,

  /**
   * Whether anyone can still join
   */
  IS_OPEN: 253,

  /**
   * Players in the room, in lobby lists
   */
  PLAYER_COUNT: 252,

  /**
   * Marks a room that's gone, in lobby lists
   */
  REMOVED: 251,

  /**
   * Names of the custom properties lobbies show
   */
  PROPS_LISTED_IN_LOBBY: 250,

  /**
   * Whether a leaver's cached events go with them
   */
  CLEANUP_CACHE_ON_LEAVE: 249,

  /**
   * Actor number of the master client
   */
  MASTER_CLIENT_ID: 248,

  /**
   * User ids with a reserved slot
   */
  EXPECTED_USERS: 247,

  /**
   * How long an inactive player keeps a seat, in ms
   */
  PLAYER_TTL: 246,

  /**
   * How long an empty room stays, in ms
   */
  EMPTY_ROOM_TTL: 245,

  /**
   * Player limit as an int
   */
  MAX_PLAYERS_INT: 243,
} as const

/**
 * One of the well-known room property keys
 */
export type GamePropertyId = (typeof GameProperty)[keyof typeof GameProperty]
