/**
 * What a user is allowed to do
 */
export const Privilege = {
  /**
   * Logged in without a name
   */
  GUEST: 0,
  /**
   * A regular user
   */
  STANDARD: 1,
  /**
   * Can kick and ban
   */
  MODERATOR: 2,
  /**
   * Can do everything
   */
  ADMINISTRATOR: 3,
} as const

/**
 * One of the privilege ids
 */
export type PrivilegeId = number
