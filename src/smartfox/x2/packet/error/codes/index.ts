/**
 * Codes for why a request failed, as both client libraries number them
 */
export const ErrorCode = {
  /**
   * Client library is too old
   */
  HANDSHAKE_API_OBSOLETE: 0,
  /**
   * No zone by that name
   */
  LOGIN_BAD_ZONENAME: 1,
  /**
   * Nobody by that name
   */
  LOGIN_BAD_USERNAME: 2,
  /**
   * Password didn't match
   */
  LOGIN_BAD_PASSWORD: 3,
  /**
   * The user is banned
   */
  LOGIN_BANNED_USER: 4,
  /**
   * No room left in the zone
   */
  LOGIN_ZONE_FULL: 5,
  /**
   * Same user is in the zone already
   */
  LOGIN_ALREADY_LOGGED: 6,
  /**
   * No room left on the server
   */
  LOGIN_SERVER_FULL: 7,
  /**
   * The zone is switched off
   */
  LOGIN_INACTIVE_ZONE: 8,
  /**
   * The word filter caught the user name
   */
  LOGIN_NAME_CONTAINS_BAD_WORDS: 9,
  /**
   * The zone takes no guests
   */
  LOGIN_GUEST_NOT_ALLOWED: 10,
  /**
   * The address is banned
   */
  LOGIN_BANNED_IP: 11,
  /**
   * Another room has that name
   */
  ROOM_DUPLICATE_NAME: 12,
  /**
   * Rooms can't go in that group
   */
  CREATE_ROOM_BAD_GROUP: 13,
  /**
   * Room name is too short or too long
   */
  ROOM_NAME_BAD_SIZE: 14,
  /**
   * The word filter caught the room name
   */
  ROOM_NAME_CONTAINS_BADWORDS: 15,
  /**
   * The zone holds no more rooms
   */
  CREATE_ROOM_ZONE_FULL: 16,
  /**
   * The user made too many rooms
   */
  CREATE_ROOM_EXCEED_USER_LIMIT: 17,
  /**
   * A room setting was invalid
   */
  CREATE_ROOM_WRONG_PARAMETER: 18,
  /**
   * Already inside that room
   */
  JOIN_ALREADY_JOINED: 19,
  /**
   * No seat left in the room
   */
  JOIN_ROOM_FULL: 20,
  /**
   * Room password didn't match
   */
  JOIN_BAD_PASSWORD: 21,
  /**
   * No such room
   */
  JOIN_BAD_ROOM: 22,
  /**
   * The room lets nobody in
   */
  JOIN_ROOM_LOCKED: 23,
  /**
   * Already listening to that group
   */
  SUBSCRIBE_GROUP_ALREADY_SUBSCRIBED: 24,
  /**
   * No such group to subscribe to
   */
  SUBSCRIBE_GROUP_NOT_FOUND: 25,
  /**
   * Wasn't listening to that group
   */
  UNSUBSCRIBE_GROUP_NOT_SUBSCRIBED: 26,
  /**
   * No such group to unsubscribe from
   */
  UNSUBSCRIBE_GROUP_NOT_FOUND: 27,
  /**
   * Free text shown as it is
   */
  GENERIC_ERROR: 28,
  /**
   * Not allowed to rename the room
   */
  ROOM_NAME_CHANGE_PERMISSION_ERR: 29,
  /**
   * Not allowed to change the room password
   */
  ROOM_PASS_CHANGE_PERMISSION_ERR: 30,
  /**
   * Not allowed to resize the room
   */
  ROOM_CAPACITY_CHANGE_PERMISSION_ERR: 31,
  /**
   * Every player seat is taken
   */
  SWITCH_NO_PLAYER_SLOTS_AVAILABLE: 32,
  /**
   * Every spectator seat is taken
   */
  SWITCH_NO_SPECTATOR_SLOTS_AVAILABLE: 33,
  /**
   * Seats only exist in game rooms
   */
  SWITCH_NOT_A_GAME_ROOM: 34,
  /**
   * The user isn't in that room
   */
  SWITCH_NOT_JOINED_IN_ROOM: 35,
  /**
   * The buddy list wouldn't load
   */
  BUDDY_LIST_LOAD_FAILURE: 36,
  /**
   * The buddy list holds no more
   */
  BUDDY_LIST_FULL: 37,
  /**
   * Can't block a buddy who is offline
   */
  BUDDY_BLOCK_FAILURE: 38,
  /**
   * Too many buddy variables
   */
  BUDDY_TOO_MANY_VARIABLES: 39,
  /**
   * The game's entry rules kept the user out
   */
  JOIN_GAME_ACCESS_DENIED: 40,
  /**
   * Quick join found no game
   */
  JOIN_GAME_NOT_FOUND: 41,
  /**
   * The invitation reply was invalid or late
   */
  INVITATION_NOT_VALID: 42,
} as const

/**
 * One of the error codes
 */
export type ErrorCodeId = (typeof ErrorCode)[keyof typeof ErrorCode]

/**
 * Message template for each code, with a %s for every parameter in order
 */
export const errorMessages: readonly string[] = [
  'Client API version is obsolete: %s; required version: %s',
  'Requested Zone %s does not exist',
  'User name %s is not recognized',
  'Wrong password for user %s',
  'User %s is banned',
  'Zone %s is full',
  'User %s is already logged in Zone %s',
  'The server is full',
  'Zone %s is currently inactive',
  'User name %s contains bad words; filtered: %s',
  'Guest users not allowed in Zone %s',
  'IP address %s is banned',
  'A Room with the same name already exists: %s',
  'Requested Group is not available - Room: %s; Group: %s',
  'Bad Room name length -  Min: %s; max: %s; passed name length: %s',
  'Room name contains bad words: %s',
  "Zone is full; can't add Rooms anymore",
  'You have exceeded the number of Rooms that you can create per session: %s',
  'Room creation failed, wrong parameter: %s',
  'Room %s already joined',
  'Room %s is full',
  'Wrong password for Room %s',
  'Requested Room does not exist',
  'Room %s is locked',
  'Group %s is already subscribed',
  'Group %s does not exist',
  'Group %s is not subscribed',
  'Group %s does not exist',
  '%s',
  'Room permission error; Room %s cannot be renamed',
  'Room permission error; Room %s cannot change password state',
  'Room permission error; Room %s cannot change capacity',
  'Switch user error; no player slots available in Room %s',
  'Switch user error; no spectator slots available in Room %s',
  'Switch user error; Room %s is not a Game Room',
  'Switch user error; you are not joined in Room %s',
  'Buddy Manager initialization error, could not load buddy list: %s',
  'Buddy Manager error, your buddy list is full; size is %s',
  'Buddy Manager error, was not able to block buddy %s because offline',
  'Buddy Manager error, you are attempting to set too many Buddy Variables; limit is %s',
  'Game %s access denied, user does not match access criteria',
  'QuickJoin action failed: no matching Rooms were found',
  'Your previous invitation reply was invalid or arrived too late',
]
