/**
 * Kinds of message that share the generic message id
 */
export const GenericMessageType = {
  /**
   * Chat everyone in a room sees
   */
  PUBLIC: 0,
  /**
   * Chat for one user
   */
  PRIVATE: 1,
  /**
   * Notice from a moderator
   */
  MODERATOR: 2,
  /**
   * Notice from an administrator
   */
  ADMIN: 3,
  /**
   * Bare data for the users of a room
   */
  OBJECT: 4,
  /**
   * Chat for one buddy
   */
  BUDDY: 5,
} as const

/**
 * Who a moderator or administrator notice goes to
 */
export const MessageRecipientMode = {
  /**
   * One user, by id
   */
  TO_USER: 0,
  /**
   * Everyone in one room, by id
   */
  TO_ROOM: 1,
  /**
   * Everyone in one room group, by name
   */
  TO_GROUP: 2,
  /**
   * Everyone in the zone
   */
  TO_ZONE: 3,
} as const

/**
 * A user or room id, a group name, or a list of user ids
 */
export type MessageRecipient = number | string | readonly number[]
