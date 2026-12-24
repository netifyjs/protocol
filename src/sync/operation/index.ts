/**
 * What a record in a state frame does
 */
export const SyncOperation = {
  /**
   * Some fields changed
   */
  update: 0,
  /**
   * Entity with every field
   */
  enter: 1,
  /**
   * Entity went out of sight
   */
  hide: 2,
  /**
   * Entity left the world
   */
  remove: 3,
} as const

/**
 * One of the operations
 */
export type SyncOperation = (typeof SyncOperation)[keyof typeof SyncOperation]
