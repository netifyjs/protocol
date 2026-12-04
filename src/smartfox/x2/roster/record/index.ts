import type { BuddyVariable } from '../../entity/variable/buddy/index.ts'

/**
 * One name on a saved buddy list
 */
export type BuddyEntry = {
  /**
   * The buddy's name
   */
  readonly name: string

  /**
   * Whether the list's owner blocked them
   */
  readonly blocked: boolean
}

/**
 * A user's buddy list as it's saved
 */
export type RosterRecord = {
  /**
   * Everyone on the list
   */
  readonly buddies: readonly BuddyEntry[]

  /**
   * The owner's variables that outlive a session
   */
  readonly variables: readonly BuddyVariable[]
}
