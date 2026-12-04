/**
 * How a random join picks among rooms that fit
 */
export const MatchmakingMode = {
  /**
   * Oldest room first
   */
  FILL_ROOM: 0,

  /**
   * Each room in turn
   */
  SERIAL_MATCHING: 1,

  /**
   * Any room
   */
  RANDOM_MATCHING: 2,
} as const

/**
 * One of the matchmaking modes
 */
export type MatchmakingModeId =
  (typeof MatchmakingMode)[keyof typeof MatchmakingMode]
