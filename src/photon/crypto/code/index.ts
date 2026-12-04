/**
 * Numbers the key exchange puts on the wire
 */
export const ExchangeCode = {
  /**
   * Internal operation that swaps public keys
   */
  OPERATION: 0,

  /**
   * Request parameter with the client's public key
   */
  CLIENT_KEY: 1,

  /**
   * Request parameter with the hash and padding choice
   */
  MODE: 2,

  /**
   * Response parameter with the server's public key
   */
  SERVER_KEY: 1,

  /**
   * Message type of the request
   */
  REQUEST: 6,

  /**
   * Message type of the response
   */
  RESPONSE: 7,

  /**
   * Status a client raises once it has a key
   */
  ESTABLISHED: 1048,

  /**
   * Status a client raises after a failed exchange
   */
  FAILED: 1049,
} as const

/**
 * Operations and events that carry tokens
 */
export const AuthCode = {
  /**
   * Classic authenticate operation
   */
  AUTHENTICATE: 230,

  /**
   * Authenticate once operation
   */
  AUTHENTICATE_ONCE: 231,

  /**
   * Event that hands out a renewed token
   */
  AUTH_EVENT: 223,
} as const

/**
 * Parameter codes of the authenticate operations
 */
export const AuthParameter = {
  /**
   * Dictionary with the mode and secrets
   */
  ENCRYPTION_DATA: 192,

  /**
   * Encryption mode the client asks for
   */
  ENCRYPTION_MODE: 193,

  /**
   * Transport the client uses next
   */
  EXPECTED_PROTOCOL: 195,

  /**
   * Nickname from custom authentication
   */
  NICKNAME: 202,

  /**
   * Region code
   */
  REGION: 210,

  /**
   * Whether lobby statistics are wanted
   */
  LOBBY_STATS: 211,

  /**
   * Custom authentication body
   */
  CLIENT_AUTHENTICATION_DATA: 214,

  /**
   * Custom authentication query string
   */
  CLIENT_AUTHENTICATION_PARAMS: 216,

  /**
   * Custom authentication provider
   */
  CLIENT_AUTHENTICATION_TYPE: 217,

  /**
   * Version of the game
   */
  APP_VERSION: 220,

  /**
   * The opaque token
   */
  TOKEN: 221,

  /**
   * Place in the queue
   */
  POSITION: 223,

  /**
   * Id of the game
   */
  APPLICATION_ID: 224,

  /**
   * Name of the player
   */
  USER_ID: 225,

  /**
   * Address of the next server
   */
  ADDRESS: 230,

  /**
   * Values custom authentication returned
   */
  DATA: 245,
} as const
