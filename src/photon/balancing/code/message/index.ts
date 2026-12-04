/* eslint-disable @typescript-eslint/no-extraneous-class */
/**
 * Debug messages the servers send
 */
export const ErrorMessage = {
  /**
   * The request carried no application id
   */
  APP_ID_MISSING: 'Application id not set',

  /**
   * The application id is an empty text
   */
  EMPTY_APP_ID: 'Empty application id',

  /**
   * The server broke
   */
  INTERNAL_ERROR: 'Internal server error',

  /**
   * The application id doesn't look like one
   */
  INVALID_APP_ID_FORMAT: 'Invalid application id format',

  /**
   * No application has that id
   */
  INVALID_APP_ID: 'Invalid application id',

  /**
   * A token was needed and none came
   */
  AUTH_TOKEN_MISSING: 'Authentication token is missing',

  /**
   * The token can't be read
   */
  AUTH_TOKEN_INVALID: 'Invalid authentication token',

  /**
   * The token's encryption is off
   */
  AUTH_TOKEN_ENCRYPTION_INVALID: 'Invalid authentication token encryption',

  /**
   * The token ran out
   */
  AUTH_TOKEN_EXPIRED: 'Authentication token expired',

  /**
   * The token isn't a kind the server takes
   */
  AUTH_TOKEN_TYPE_NOT_SUPPORTED: 'Authentication token type not supported',

  /**
   * The transport isn't served
   */
  PROTOCOL_NOT_SUPPORTED: 'Network protocol not supported',

  /**
   * No user id came with the request
   */
  EMPTY_USER_ID: 'UserId is null or empty',

  /**
   * Authentication data is neither text nor bytes
   */
  INVALID_TYPE_FOR_AUTH_DATA: 'Invalid type for auth data',

  /**
   * Encryption data lacks something
   */
  INVALID_ENCRYPTION_DATA: 'Encryption data are incomplete. ErrorMsg:{0}',

  /**
   * Datagram encryption was asked for off UDP
   */
  ENCRYPTION_MODE_MISMATCH: 'Udp encryption is used for non Udp protocol',

  /**
   * Master and Game Server take tokens alone
   */
  INVALID_AUTHENTICATION_TYPE:
    'Invalid authentication type. Only Token auth supported by master and gameserver',

  /**
   * The server is still starting
   */
  SERVER_IS_NOT_READY: 'Server is not ready. Try to reconnect later',

  /**
   * The encryption mode is unknown
   */
  INVALID_ENCRYPTION_MODE:
    'Requested encryption mode is not supported by server. RequestedMode={0}',

  /**
   * Authenticating without a token is switched off
   */
  NON_TOKEN_AUTH_IS_NOT_ALLOWED: 'Non token authentication is not allowed',

  /**
   * Too many game versions at once
   */
  TOO_MANY_VIRTUAL_APP_VERSIONS: 'Too many application versions are in use',

  /**
   * The server took too long
   */
  REQUEST_TIMED_OUT: 'Request timed out',

  /**
   * The account service has no such application
   */
  APP_ID_NOT_FOUND: 'AppId not found',

  /**
   * Waiting in the queue took too long
   */
  QUEUE_TIMEOUT: 'Queue timeout',

  /**
   * The queue is full
   */
  QUEUE_FULL: 'Queue full',

  /**
   * The queue is down
   */
  QUEUE_OFFLINE: 'Queue offline',

  /**
   * The game has no authentication service configured
   */
  CUSTOM_AUTH_USED_BUT_NOT_SETUP:
    'Custom Authenitcation is used but it is not set up for aplication',

  /**
   * The Name Server wants secure WebSocket
   */
  NAME_SERVER_SECURE_CONNECTION_REQUIRED:
    'According to account setting user should use one of secure connection type - WSS',

  /**
   * No more lobbies can be made
   */
  LOBBIES_LIMIT_REACHED: 'Limit of lobbies are reached. Can not create lobby',

  /**
   * Lobby names and types differ in count
   */
  LOBBY_TYPES_LENGTH_MISMATCH:
    'LobbyTypes lenght does not match LobbyNames lenght',

  /**
   * Lobby names came without types
   */
  LOBBY_TYPES_NOT_SET: 'Lobby types not set',

  /**
   * No Game Server is available
   */
  FAILED_TO_GET_SERVER_INSTANCE: 'Failed to get server instance.',

  /**
   * The peer is in no lobby
   */
  LOBBY_NOT_JOINED: 'Lobby not joined',

  /**
   * The peer has not authenticated
   */
  NOT_AUTHORIZED: 'Not authorized',

  /**
   * An authenticate is still running
   */
  AUTHENTICATING: 'Already authenticating',

  /**
   * The peer authenticated before
   */
  ALREADY_AUTHENTICATED: 'Already authenticated',

  /**
   * The Master has no web service
   */
  RPC_IS_NOT_SETUP: "Rpc Service isn't setup",

  /**
   * A SQL filter contains a semicolon
   */
  SEMICOLON_IN_QUERY_DATA: 'Semicolon is not allowed in query data',

  /**
   * A SQL filter contains a banned word
   */
  WORD_IN_QUERY_DATA: 'Word {0} is not allowed in query data',

  /**
   * Master and Game Server want a secure connection
   */
  SECURE_CONNECTION_REQUIRED:
    'According to server side setting user should use one of secure connection type - WSS, Encrypted UDP or others',

  /**
   * The lobby type is above the known ones
   */
  INVALID_LOBBY_TYPE: 'Invalid lobby type',

  /**
   * The peer is too early or too late in its join
   */
  OPERATION_NOT_ALLOWED_ON_JOIN_STAGE:
    'Operation is not allowed on this join stage',

  /**
   * The peer is in no room
   */
  PEER_NOT_JOINED_TO_ROOM: 'Room not joined',

  /**
   * No such cache slice
   */
  CACHE_SLICE_NOT_AVAILABLE: 'Requested cache slice={0} not available.',

  /**
   * A new room asks for too long an empty time
   */
  MAX_TTL_EXCEEDED:
    'Can not create game with EmptyRoomTtl={0} max allowed is {1}.',

  /**
   * A change asks for too long an empty time
   */
  SET_PROPERTIES_MAX_TTL_EXCEEDED:
    'Can not set EmptyRoomTtl={0}. max allowed is {1}.',

  /**
   * The receiver group is unknown
   */
  INVALID_RECEIVER_GROUP: 'Invalid ReceiverGroup ',

  /**
   * No such actor
   */
  ACTOR_NOT_FOUND: 'Actor with number {0} not found.',

  /**
   * The actor is still joining
   */
  ACTOR_JOINING_NOT_COMPLETE:
    'Joining of actor with number {0} is not complete. Broadcast is not allowed',

  /**
   * Too many forwarded calls
   */
  HTTP_FORWARDED_OPERATIONS_LIMIT_REACHED:
    'Limit ({0} per second) of WebRPC requests or operation calls with HttpForward flag are reached',

  /**
   * Slots for expected users could not be reserved
   */
  CANT_ADD_SLOTS: 'Server can not add expected users to game',

  /**
   * The user id is in the room
   */
  USER_ALREADY_JOINED:
    "Join failed: UserId '{0}' already joined the specified game (JoinMode={1}).",

  /**
   * The actor is in the room
   */
  USER_WITH_ACTOR_ID_ALREADY_JOINED:
    "Join failed: ActorId '{0}' already joined the specified game (JoinMode={1}).",

  /**
   * No room has that name
   */
  GAME_ID_DOES_NOT_EXIST: 'Game does not exist',

  /**
   * The room is closed
   */
  GAME_CLOSED: 'Game closed',

  /**
   * The room is full
   */
  GAME_FULL: 'Game full',

  /**
   * A room could not be set up again
   */
  REINIT_GAME_FAILED: 'Reinit game failed',

  /**
   * The operation code is not one a room takes
   */
  INVALID_OPERATION_CODE: 'Invalid operation code',

  /**
   * The user is not in the room
   */
  USER_NOT_FOUND: 'User does not exist in this game',

  /**
   * Join mode 2 came with expected users
   */
  REJOIN_OR_JOIN_WITH_EXPECTED_PLAYER:
    'Expected users does not support JoinMode=2',

  /**
   * The room keeps no seats for returning players
   */
  REJOIN_NOT_SUPPORTED: 'Room does not support rejoing. PlayerTTL is 0',

  /**
   * The user id was removed from the room
   */
  JOIN_FAILED_FOUND_EXCLUDED_USER_ID: 'UserId found in excluded list',

  /**
   * A room with that name exists
   */
  GAME_ALREADY_EXISTS: 'A game with the specified id already exist.',

  /**
   * The Game Server has no web service
   */
  WEB_RPC_IS_NOT_ENABLED: 'WebRPC is not enabled',

  /**
   * The event code is reserved
   */
  SIMULATES_PHOTON_EVENT:
    'Raising of photon events (higher than {0}) is not allowed',

  /**
   * A property change carried no properties
   */
  EMPTY_PROPERTIES_COLLECTION:
    'Properties collection can not be empty for SetProperties operation',

  /**
   * The room closed over its event cache
   */
  GAME_CLOSED_CACHE_DISCARDED:
    'Game closed because of reaching of cached events limit',

  /**
   * Nobody can come back after the cache overflowed
   */
  REJOINING_BLOCKED_CACHE_EXCEEDED:
    'Rejoining blocked because cached events limit was reached',

  /**
   * Told to everyone once the cache overflows
   */
  ROOM_CLOSED_CACHED_EVENTS_LIMIT_EXCEEDED:
    'Room closed because of exceeding event cache limits',

  /**
   * The event cache is full
   */
  CACHED_EVENTS_LIMIT_EXCEEDED: 'Rooms event cache limit exceeded',

  /**
   * An expected user id is empty
   */
  SLOT_CAN_NOT_HAVE_EMPTY_NAME: 'Slot name can not be empty',

  /**
   * A plugin set properties too early
   */
  SET_PROPERTIES_BEFORE_CONTINUE:
    'Usage of SetProperties is prohibited before calling ICrateGameCallInfo.Coninue',

  /**
   * A create or join tried to pick the master client
   */
  MASTER_CLIENT_ID_THROUGH_CREATE_OR_JOIN:
    'It is not allowed to set MasterClientId through Create/Join Game request',

  /**
   * The server has no such operation
   */
  UNKNOWN_OPERATION_CODE: 'Unknown operation code',

  /**
   * A well-known property has the wrong type
   */
  INVALID_PROPERTY_TYPE:
    'Invalid type for property {0}. Expected type {1} but is {2}',

  /**
   * AuthenticateOnce came in the clear
   */
  AUTH_ONCE_OVER_UNSECURE_CHANNEL:
    'AuthOnce can not be used over unsecure channel',

  /**
   * The region is closed
   */
  NO_CONNECTIONS_ALLOWED_ON_REGION: 'No connections allowed on region {0}.',

  /**
   * A region list was asked for without an application id
   */
  APP_ID_REQUIRED: 'AppId required',

  /**
   * The user is blocked
   */
  USER_BLOCKED: 'User blocked',

  /**
   * The client should go to another Master
   */
  REDIRECT: 'redirect',

  /**
   * Custom authentication parameters are wrong
   */
  PARAMETER_INVALID: 'Parameter invalid',

  /**
   * No such authentication provider
   */
  AUTHENTICATION_TYPE_NOT_SUPPORTED: 'Authentication type not supported',

  /**
   * Authentication data has a type the provider refuses
   */
  AUTHENTICATION_DATA_TYPE_NOT_SUPPORTED:
    'Authentication data type not supported',

  /**
   * A JSON provider got something other than a dictionary
   */
  JSON_MODE_AUTHENTICATION_DATA:
    'JSON mode is on. ClientAuthenticationData could have only type Dictionary<string, object>',

  /**
   * The authentication service sent nothing
   */
  CUSTOM_AUTHENTICATION_NO_RESPONSE_DATA:
    'Custom authentication got no response data.',

  /**
   * The authentication service sent an empty text
   */
  CUSTOM_AUTHENTICATION_EMPTY_RESPONSE:
    'Custom authentication got empty response string.',

  /**
   * The authentication service's answer can't be read
   */
  CUSTOM_AUTHENTICATION_DESERIALIZATION_FAILED:
    'Custom authentication deserialization failed: {0}',

  /**
   * The authentication service failed
   */
  CUSTOM_AUTHENTICATION_SERVICE_ERROR:
    'Custom authentication service error: {0}',

  /**
   * A required parameter is absent
   */
  MISSING_VALUE: 'Missing value {0}',

  /**
   * A parameter has the wrong type
   */
  WRONG_PARAMETER_TYPE:
    'Wrong parameter value {0}: should be {1} but received {2}',
} as const

/**
 * One of the debug messages
 */
export type ErrorMessageText = (typeof ErrorMessage)[keyof typeof ErrorMessage]

/**
 * Fills the placeholders of debug messages
 * @class
 */
export class ErrorMessages {
  /**
   * A message with its placeholders filled in
   * @param template one of the debug messages
   * @param values what replaces each placeholder, in order
   */
  public static format(
    template: string,
    ...values: readonly (string | number)[]
  ): string {
    return template.replace(
      /\{(\d+)\}/g,
      (match: string, index: string): string =>
        String(values[Number(index)] ?? match),
    )
  }
}
