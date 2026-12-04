/**
 * Byte keys of the well-known actor properties
 */
export const ActorProperty = {
  /**
   * Nickname
   */
  PLAYER_NAME: 255,

  /**
   * Whether the actor is away but keeps a seat
   */
  IS_INACTIVE: 254,

  /**
   * User id, in rooms that publish it
   */
  USER_ID: 253,
} as const

/**
 * One of the well-known actor property keys
 */
export type ActorPropertyId = (typeof ActorProperty)[keyof typeof ActorProperty]
