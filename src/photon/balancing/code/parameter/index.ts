/**
 * Parameter codes of the LoadBalancing protocol
 */
export const ParameterCode = {
  /**
   * Name of the room
   */
  ROOM_NAME: 255,

  /**
   * Actor number of whoever sent or is meant
   */
  ACTOR_NUMBER: 254,

  /**
   * Actor whose properties changed
   */
  TARGET_ACTOR_NUMBER: 253,

  /**
   * Actor numbers
   */
  ACTOR_LIST: 252,

  /**
   * What an old Hive disconnect event carries
   */
  DISCONNECT_REASON: 252,

  /**
   * Properties to set, or which kinds to get
   */
  PROPERTIES: 251,

  /**
   * Whether others hear about the change
   */
  BROADCAST: 250,

  /**
   * Actor properties
   */
  PLAYER_PROPERTIES: 249,

  /**
   * Room properties
   */
  GAME_PROPERTIES: 248,

  /**
   * What to do with the event cache
   */
  CACHE: 247,

  /**
   * Who gets a raised event
   */
  RECEIVER_GROUP: 246,

  /**
   * Event content, SQL filter or authentication values
   */
  DATA: 245,

  /**
   * Event code to raise
   */
  CODE: 244,

  /**
   * Whether the event skips the send queue
   */
  FLUSH: 243,

  /**
   * Whether a leaver's cached events go with them
   */
  CLEANUP_CACHE_ON_LEAVE: 241,

  /**
   * Interest group a raised event goes to
   */
  GROUP: 240,

  /**
   * Interest groups to leave
   */
  REMOVE: 239,

  /**
   * Whether user ids show up in actor properties
   */
  PUBLISH_USER_ID: 239,

  /**
   * Interest groups to join, or expected user ids
   */
  ADD: 238,

  /**
   * Whether join and leave events are left out
   */
  SUPPRESS_ROOM_EVENTS: 237,

  /**
   * How long an empty room stays, in ms
   */
  EMPTY_ROOM_TTL: 236,

  /**
   * How long an inactive player keeps a seat, in ms
   */
  PLAYER_TTL: 235,

  /**
   * Web flags for forwarding to a web service
   */
  EVENT_FORWARD: 234,

  /**
   * Whether the actor only went inactive
   */
  IS_INACTIVE: 233,

  /**
   * Whether a user id may join once
   */
  CHECK_USER_ON_JOIN: 232,

  /**
   * Values properties must have for a change to apply
   */
  EXPECTED_VALUES: 231,

  /**
   * Address of the next server
   */
  ADDRESS: 230,

  /**
   * Players in rooms
   */
  PEER_COUNT: 229,

  /**
   * Whether a join replaces an active actor
   */
  FORCE_REJOIN: 229,

  /**
   * Rooms
   */
  GAME_COUNT: 228,

  /**
   * Most rooms a lobby list may hold
   */
  GAME_LIST_COUNT: 228,

  /**
   * Players on the Master
   */
  MASTER_PEER_COUNT: 227,

  /**
   * User id of the player
   */
  USER_ID: 225,

  /**
   * Id of the game
   */
  APPLICATION_ID: 224,

  /**
   * Place in the queue
   */
  POSITION: 223,

  /**
   * How a random join picks a room
   */
  MATCHMAKING_TYPE: 223,

  /**
   * Rooms by name
   */
  GAME_LIST: 222,

  /**
   * The opaque authentication token
   */
  TOKEN: 221,

  /**
   * Version of the game
   */
  APP_VERSION: 220,

  /**
   * Id of the Game Server node
   */
  NODE_ID: 219,

  /**
   * A message in words
   */
  INFO: 218,

  /**
   * Custom authentication provider
   */
  CLIENT_AUTHENTICATION_TYPE: 217,

  /**
   * Custom authentication query string
   */
  CLIENT_AUTHENTICATION_PARAMS: 216,

  /**
   * What a join does about missing rooms and returning players
   */
  JOIN_MODE: 215,

  /**
   * Custom authentication body
   */
  CLIENT_AUTHENTICATION_DATA: 214,

  /**
   * Name of a lobby
   */
  LOBBY_NAME: 213,

  /**
   * Kind of a lobby
   */
  LOBBY_TYPE: 212,

  /**
   * Whether lobby statistics are wanted
   */
  LOBBY_STATS: 211,

  /**
   * Region code
   */
  REGION: 210,

  /**
   * Old cloud node details
   */
  AZURE_NODE_INFO: 210,

  /**
   * Path of a web service call
   */
  URI_PATH: 209,

  /**
   * Old cloud node id
   */
  AZURE_LOCAL_NODE_ID: 209,

  /**
   * What a web service call sends or returns
   */
  WEB_RPC_PARAMETERS: 208,

  /**
   * Old cloud master node id
   */
  AZURE_MASTER_NODE_ID: 208,

  /**
   * Result code of a web service call
   */
  WEB_RPC_RETURN_CODE: 207,

  /**
   * Result of a web service call in words
   */
  WEB_RPC_RETURN_MESSAGE: 206,

  /**
   * Index of a cache slice
   */
  CACHE_SLICE_INDEX: 205,

  /**
   * Names of the plugins a room wants
   */
  PLUGINS: 204,

  /**
   * Actor number of the new master client
   */
  MASTER_CLIENT_ID: 203,

  /**
   * Nickname from custom authentication
   */
  NICKNAME: 202,

  /**
   * Name of the plugin a room runs
   */
  PLUGIN_NAME: 201,

  /**
   * Version of the plugin a room runs
   */
  PLUGIN_VERSION: 200,

  /**
   * Server side authentication flags
   */
  FLAGS: 199,

  /**
   * Server side cloud kind
   */
  CLOUD_TYPE: 198,

  /**
   * Server side reason a room went away
   */
  GAME_REMOVE_REASON: 197,

  /**
   * Cluster the client landed on
   */
  CLUSTER: 196,

  /**
   * Transport the client uses next
   */
  EXPECTED_PROTOCOL: 195,

  /**
   * Data sent along with the init message
   */
  CUSTOM_INIT_DATA: 194,

  /**
   * Encryption mode the client asks for
   */
  ENCRYPTION_MODE: 193,

  /**
   * Dictionary with the mode and secrets
   */
  ENCRYPTION_DATA: 192,

  /**
   * Room options as bits
   */
  ROOM_OPTION_FLAGS: 191,

  /**
   * Matchmaking ticket
   */
  TICKET: 190,

  /**
   * Matchmaking group, never sent
   */
  MATCHMAKING_GROUP_ID: 189,

  /**
   * Whether a random join may return the same room again
   */
  ALLOW_REPEATS: 188,

  /**
   * Whether the client reports connection quality
   */
  REPORT_QOS: 187,

  /**
   * Bits that narrow a friend search
   */
  FIND_FRIENDS_OPTIONS: 2,

  /**
   * Room of each friend, or an empty text
   */
  FIND_FRIENDS_RESPONSE_ROOM_ID_LIST: 2,

  /**
   * User ids to look up
   */
  FIND_FRIENDS_REQUEST_LIST: 1,

  /**
   * Whether each friend is online
   */
  FIND_FRIENDS_RESPONSE_ONLINE_LIST: 1,

  /**
   * Whether lobby statistics are wanted from now on
   */
  SERVER_SETTINGS_LOBBY_STATS: 0,

  /**
   * How long a Game Server has left
   */
  GAME_SERVER_OFFLINE_TIME_LEFT: 0,
} as const

/**
 * One of the parameter codes
 */
export type ParameterCodeId = (typeof ParameterCode)[keyof typeof ParameterCode]
