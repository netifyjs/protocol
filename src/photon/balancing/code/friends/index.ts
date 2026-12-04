/**
 * Bits that narrow which rooms a friend search reports
 */
export const FindFriendsOption = {
  /**
   * Rooms that exist on a Game Server
   */
  CREATED_ON_GAME_SERVER: 0x1,

  /**
   * Visible rooms
   */
  VISIBLE: 0x2,

  /**
   * Open rooms
   */
  OPEN: 0x4,
} as const

/**
 * One of the friend search bits
 */
export type FindFriendsOptionId =
  (typeof FindFriendsOption)[keyof typeof FindFriendsOption]

/**
 * Limits of a friend search
 */
export const FindFriendsLimit = {
  /**
   * Most names one request may carry
   */
  NAMES: 512,
} as const
