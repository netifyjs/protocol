import type { BuddyRecord, BuddyStore } from '../store/index.ts'

/**
 * Keeps buddy lists for as long as the server runs
 * @class
 */
export class MemoryBuddyStore implements BuddyStore {
  /**
   * Lists by user name
   */
  private readonly records: Map<string, BuddyRecord>

  /**
   * Starts with no lists
   */
  public constructor() {
    this.records = new Map<string, BuddyRecord>()
  }

  /**
   * The saved list of a user, or null
   * @param name whose list
   */
  public load(name: string): Promise<BuddyRecord | null> {
    return Promise.resolve<BuddyRecord | null>(this.records.get(name) ?? null)
  }

  /**
   * Saves a user's list
   * @param name whose list
   * @param record what to keep
   */
  public save(name: string, record: BuddyRecord): Promise<void> {
    this.records.set(name, record)

    return Promise.resolve()
  }
}
