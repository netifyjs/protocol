/**
 * Kinds of lobby
 */
export const LobbyType = {
  /**
   * Sends room lists to everyone in it
   */
  DEFAULT: 0,

  /**
   * Server only lobby with channels
   */
  CHANNEL: 1,

  /**
   * Rooms are matched with SQL like filters
   */
  SQL: 2,

  /**
   * Keeps rooms listed after everyone left
   */
  ASYNC_RANDOM: 3,
} as const

/**
 * One of the lobby types
 */
export type LobbyTypeId = (typeof LobbyType)[keyof typeof LobbyType]
