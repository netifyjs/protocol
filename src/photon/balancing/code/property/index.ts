/**
 * Which properties a GetProperties call wants
 */
export const PropertyTypeFlag = {
  /**
   * Nothing
   */
  NONE: 0,

  /**
   * Room properties
   */
  GAME: 1,

  /**
   * Actor properties
   */
  ACTOR: 2,

  /**
   * Both kinds
   */
  GAME_AND_ACTOR: 3,
} as const

/**
 * One of the property type flags
 */
export type PropertyTypeFlagId =
  (typeof PropertyTypeFlag)[keyof typeof PropertyTypeFlag]
