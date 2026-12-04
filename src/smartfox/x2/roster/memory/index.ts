import type { RosterRecord } from '../record/index.ts'
import type { RosterStore } from '../store/index.ts'

/**
 * Keeps buddy lists in memory, gone on restart
 * @class
 */
export class MemoryRosterStore implements RosterStore {
  /**
   * Lists by zone and owner
   */
  private readonly records: Map<string, RosterRecord>

  /**
   * Starts with no lists
   */
  public constructor() {
    this.records = new Map<string, RosterRecord>()
  }

  /**
   * A user's saved list, or null
   * @param zone zone the user is in
   * @param name whose list it is
   */
  public load(zone: string, name: string): Promise<RosterRecord | null> {
    return Promise.resolve(this.records.get(`${zone}\n${name}`) ?? null)
  }

  /**
   * Saves a user's list
   * @param zone zone the user is in
   * @param name whose list it is
   * @param record what to keep
   */
  public save(zone: string, name: string, record: RosterRecord): Promise<void> {
    this.records.set(`${zone}\n${name}`, record)

    return Promise.resolve()
  }
}
