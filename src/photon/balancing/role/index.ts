/**
 * The three kinds of LoadBalancing server
 */
export const ServerRole = {
  /**
   * Authenticates and points at a Master
   */
  NAME: 0,

  /**
   * Lobbies and matchmaking
   */
  MASTER: 1,

  /**
   * Hosts the rooms
   */
  GAME: 2,
} as const

/**
 * One of the server roles
 */
export type ServerRoleId = (typeof ServerRole)[keyof typeof ServerRole]
