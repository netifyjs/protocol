import type { BanRecord, BanStore } from '../store/index.ts'

/**
 * Keeps bans for as long as the server runs
 * @class
 */
export class MemoryBanStore implements BanStore {
  /**
   * Bans by lowercase name
   */
  private readonly records: Map<string, BanRecord>

  /**
   * Starts with nobody banned
   */
  public constructor() {
    this.records = new Map<string, BanRecord>()
  }

  /**
   * The ban on a name or address, or null
   * @param name who's asking to log in
   * @param address where they connected from
   */
  public find(name: string, address: string): Promise<BanRecord | null> {
    const named = this.records.get(name.toLowerCase())
    if (named !== undefined) return Promise.resolve<BanRecord | null>(named)

    for (const record of this.records.values()) {
      if (record.address !== '' && record.address === address) {
        return Promise.resolve<BanRecord | null>(record)
      }
    }

    return Promise.resolve<BanRecord | null>(null)
  }

  /**
   * Saves a ban
   * @param record what to keep
   */
  public save(record: BanRecord): Promise<void> {
    this.records.set(record.name.toLowerCase(), record)

    return Promise.resolve()
  }

  /**
   * Deletes the ban on a name
   * @param name who to forgive
   */
  public remove(name: string): Promise<void> {
    this.records.delete(name.toLowerCase())

    return Promise.resolve()
  }
}
