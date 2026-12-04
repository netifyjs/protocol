/**
 * Return codes of operation responses
 */
export const ErrorCode = {
  /**
   * It worked
   */
  OK: 0,

  /**
   * The server broke
   */
  INTERNAL_SERVER_ERROR: -1,

  /**
   * The request made no sense
   */
  OPERATION_INVALID: -2,

  /**
   * The request isn't allowed right now
   */
  OPERATION_DENIED: -3,

  /**
   * A value is outside what the server takes
   */
  ARGUMENT_OUT_OF_RANGE: -4,

  /**
   * The parameters are wrong
   */
  INVALID_REQUEST_PARAMETERS: -6,

  /**
   * Authentication was refused
   */
  INVALID_AUTHENTICATION: 32767,

  /**
   * A room with that name exists
   */
  GAME_ID_ALREADY_EXISTS: 32766,

  /**
   * The room is full
   */
  GAME_FULL: 32765,

  /**
   * The room is closed
   */
  GAME_CLOSED: 32764,

  /**
   * Old matchmaking code, unused
   */
  ALREADY_MATCHED: 32763,

  /**
   * No server has room left
   */
  SERVER_FULL: 32762,

  /**
   * The user is blocked
   */
  USER_BLOCKED: 32761,

  /**
   * No room fits the random join
   */
  NO_RANDOM_MATCH_FOUND: 32760,

  /**
   * The client should ask another Master again
   */
  REDIRECT_REPEAT: 32759,

  /**
   * No room has that name
   */
  GAME_DOES_NOT_EXIST: 32758,

  /**
   * The application is at its player limit
   */
  MAX_CCU_REACHED: 32757,

  /**
   * The region isn't available
   */
  INVALID_REGION: 32756,

  /**
   * The authentication service said no
   */
  CUSTOM_AUTHENTICATION_FAILED: 32755,

  /**
   * The authentication service is too busy
   */
  CUSTOM_AUTHENTICATION_OVERLOAD: 32754,

  /**
   * The token ran out
   */
  AUTHENTICATION_TOKEN_EXPIRED: 32753,

  /**
   * A plugin failed
   */
  PLUGIN_REPORTED_ERROR: 32752,

  /**
   * The plugin asked for isn't the one loaded
   */
  PLUGIN_MISMATCH: 32751,

  /**
   * This connection is in the room already
   */
  JOIN_FAILED_PEER_ALREADY_JOINED: 32750,

  /**
   * The user id is in the room, inactive
   */
  JOIN_FAILED_FOUND_INACTIVE_JOINER: 32749,

  /**
   * No seat to come back to
   */
  JOIN_FAILED_WITH_REJOINER_NOT_FOUND: 32748,

  /**
   * The user id was removed from the room
   */
  JOIN_FAILED_FOUND_EXCLUDED_USER_ID: 32747,

  /**
   * The user id is in the room, active
   */
  JOIN_FAILED_FOUND_ACTIVE_JOINER: 32746,

  /**
   * Too many forwarded calls
   */
  HTTP_LIMIT_REACHED: 32745,

  /**
   * A web service call failed
   */
  EXTERNAL_HTTP_CALL_FAILED: 32744,

  /**
   * Too many operations
   */
  OPERATION_LIMIT_REACHED: 32743,

  /**
   * Reserving slots for expected users failed
   */
  SLOT_ERROR: 32742,

  /**
   * The encryption data is wrong
   */
  INVALID_ENCRYPTION_PARAMETERS: 32741,

  /**
   * The server wants a secure connection
   */
  SECURE_CONNECTION_REQUIRED: 32740,

  /**
   * The room cached too many events
   */
  EVENT_CACHE_EXCEEDED: 32739,

  /**
   * Named by Photon 5, absent from its source
   */
  CONNECTION_SWITCH: 32735,

  /**
   * Named by Photon 5, absent from its source
   */
  ACTOR_REMOVED: 32734,

  /**
   * Named by Photon 5, absent from its source
   */
  INVALID_SERVER_TO_SERVER_PROTOCOL: 32732,
} as const

/**
 * One of the return codes
 */
export type ErrorCodeId = (typeof ErrorCode)[keyof typeof ErrorCode]

/**
 * Results of the authentication step inside the server
 */
export const AuthErrorCode = {
  /**
   * The authentication request succeeded
   */
  OK: 0,

  /**
   * No Master serves the application
   */
  APPLICATION_OFFLINE: 1,

  /**
   * The request had no token
   */
  AUTH_TOKEN_MISSING: 2,

  /**
   * The client's transport isn't supported
   */
  PROTOCOL_NOT_SUPPORTED: 3,
} as const

/**
 * One of the authentication results
 */
export type AuthErrorCodeId = (typeof AuthErrorCode)[keyof typeof AuthErrorCode]

/**
 * Codes plugins report failures with
 */
export const PluginErrorCode = {
  /**
   * A callback never finished its call
   */
  MISSING_CALL_PROCESSING: 0,

  /**
   * Something threw
   */
  UNHANDLED_EXCEPTION: 1,

  /**
   * An asynchronous callback threw
   */
  ASYNC_CALLBACK_EXCEPTION: 2,

  /**
   * A property change didn't meet its conditions
   */
  SET_PROPERTIES_PRECONDITIONS_FAIL: 3,

  /**
   * Expected values did not match
   */
  SET_PROPERTIES_CAS_FAIL: 4,

  /**
   * A property change threw
   */
  SET_PROPERTIES_EXCEPTION: 5,

  /**
   * First code a product may define
   */
  PRODUCT_SPECIFIC: 1000,

  /**
   * First code a game may define
   */
  USER_DEFINED: 2000,
} as const

/**
 * One of the plugin codes
 */
export type PluginErrorCodeId =
  (typeof PluginErrorCode)[keyof typeof PluginErrorCode]
