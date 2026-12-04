/**
 * One ban as it's saved
 */
export type BanRecord = {
  /**
   * Who's banned
   */
  readonly name: string

  /**
   * Where they connected from, or empty
   */
  readonly address: string

  /**
   * Clock time it ends in ms, null for never
   */
  readonly until: number | null
}

/**
 * Where bans are kept between restarts
 */
export type BanStore = {
  /**
   * The ban on a name or address, or null
   * @param name who's asking to log in
   * @param address where they connected from
   */
  find(name: string, address: string): Promise<BanRecord | null>

  /**
   * Saves a ban
   * @param record what to keep
   */
  save(record: BanRecord): Promise<void>

  /**
   * Deletes the ban on a name
   * @param name who to forgive
   */
  remove(name: string): Promise<void>
}
