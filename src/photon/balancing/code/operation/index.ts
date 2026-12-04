/**
 * Operation codes of the LoadBalancing protocol
 */
export const OperationCode = {
  /**
   * Old Lite join, refused by every server
   */
  JOIN: 255,

  /**
   * Leaves the room
   */
  LEAVE: 254,

  /**
   * Sends an event to others in the room
   */
  RAISE_EVENT: 253,

  /**
   * Changes room or actor properties
   */
  SET_PROPERTIES: 252,

  /**
   * Asks for room or actor properties
   */
  GET_PROPERTIES: 251,

  /**
   * Old key exchange, now done by the transport
   */
  EXCHANGE_KEYS: 250,

  /**
   * Keep-alive a Game Server answers with nothing
   */
  PING: 249,

  /**
   * Joins and leaves interest groups
   */
  CHANGE_GROUPS: 248,

  /**
   * Authenticates and sets up encryption in one go
   */
  AUTHENTICATE_ONCE: 231,

  /**
   * Authenticates on any server
   */
  AUTHENTICATE: 230,

  /**
   * Enters a lobby
   */
  JOIN_LOBBY: 229,

  /**
   * Goes back out of the lobby
   */
  LEAVE_LOBBY: 228,

  /**
   * Makes a room
   */
  CREATE_GAME: 227,

  /**
   * Enters a room by name
   */
  JOIN_GAME: 226,

  /**
   * Enters any room that fits
   */
  JOIN_RANDOM_GAME: 225,

  /**
   * Stops a random join, never sent
   */
  CANCEL_JOIN_RANDOM: 224,

  /**
   * Asks where a room lives, for operators
   */
  DEBUG_GAME: 223,

  /**
   * Looks up friends by user id
   */
  FIND_FRIENDS: 222,

  /**
   * Asks for lobby statistics
   */
  GET_LOBBY_STATS: 221,

  /**
   * Lists regions and their Master addresses
   */
  GET_REGIONS: 220,

  /**
   * Calls a web service through the server
   */
  WEB_RPC: 219,

  /**
   * Changes what the server sends this peer
   */
  SERVER_SETTINGS: 218,

  /**
   * Lists rooms of a SQL lobby
   */
  GET_GAME_LIST: 217,
} as const

/**
 * One of the operation codes
 */
export type OperationCodeId = (typeof OperationCode)[keyof typeof OperationCode]
