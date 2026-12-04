import type { BanModeId, BanRecord } from '../record/index.ts'

/**
 * Where bans are kept between restarts
 */
export type BanStore = {
  /**
   * The ban on a name or address, or null
   * @param zone zone the login is for
   * @param mode what the ban is tied to
   * @param value the name or address
   */
  find(zone: string, mode: BanModeId, value: string): Promise<BanRecord | null>

  /**
   * Saves a ban
   * @param record what to keep
   */
  save(record: BanRecord): Promise<void>

  /**
   * Deletes a ban
   * @param zone zone it applies to
   * @param mode what the ban is tied to
   * @param value the name or address
   */
  remove(zone: string, mode: BanModeId, value: string): Promise<void>
}
