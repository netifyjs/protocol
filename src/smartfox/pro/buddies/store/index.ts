/**
 * One user's buddy list as it's saved
 */
export type BuddyRecord = {
  /**
   * Names on the list
   */
  readonly buddies: readonly string[]

  /**
   * Names on the list that are blocked
   */
  readonly blocked: readonly string[]

  /**
   * The user's own buddy variables
   */
  readonly variables: Readonly<Record<string, string>>
}

/**
 * Where buddy lists are kept between sessions
 */
export type BuddyStore = {
  /**
   * The saved list of a user, or null
   * @param name whose list
   */
  load(name: string): Promise<BuddyRecord | null>

  /**
   * Saves a user's list
   * @param name whose list
   * @param record what to keep
   */
  save(name: string, record: BuddyRecord): Promise<void>
}
