import type { RosterRecord } from '../record/index.ts'

/**
 * Where buddy lists are kept between sessions
 */
export type RosterStore = {
  /**
   * A user's saved list, or null
   * @param zone zone the user is in
   * @param name whose list it is
   */
  load(zone: string, name: string): Promise<RosterRecord | null>

  /**
   * Saves a user's list
   * @param zone zone the user is in
   * @param name whose list it is
   * @param record what to keep
   */
  save(zone: string, name: string, record: RosterRecord): Promise<void>
}
