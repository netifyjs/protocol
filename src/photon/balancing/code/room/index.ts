/**
 * Bits of the room option flags parameter
 */
export const RoomOptionFlag = {
  /**
   * One active connection per user id
   */
  CHECK_USER_ON_JOIN: 0x01,

  /**
   * A leaver's cached events go with them
   */
  DELETE_CACHE_ON_LEAVE: 0x02,

  /**
   * No join or leave events
   */
  SUPPRESS_ROOM_EVENTS: 0x04,

  /**
   * User ids show up in actor properties
   */
  PUBLISH_USER_ID: 0x08,

  /**
   * Null property values delete their keys
   */
  DELETE_NULL_PROPS: 0x10,

  /**
   * Property changes echo to whoever made them
   */
  BROADCAST_PROPS_CHANGE_TO_ALL: 0x20,

  /**
   * No player details in join events
   */
  SUPPRESS_PLAYER_INFO: 0x40,
} as const

/**
 * One of the room option bits
 */
export type RoomOptionFlagId =
  (typeof RoomOptionFlag)[keyof typeof RoomOptionFlag]
