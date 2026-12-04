/**
 * What a join does about missing rooms and returning players
 */
export const JoinMode = {
  /**
   * Joins a room that exists
   */
  DEFAULT: 0,

  /**
   * Makes the room if it's missing
   */
  CREATE_IF_NOT_EXISTS: 1,

  /**
   * Takes back an old seat, or joins fresh
   */
  JOIN_OR_REJOIN: 2,

  /**
   * Takes back an old seat, or fails
   */
  REJOIN_ONLY: 3,
} as const

/**
 * One of the join modes
 */
export type JoinModeId = (typeof JoinMode)[keyof typeof JoinMode]
