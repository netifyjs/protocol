import type { BanModeId, BanRecord } from '../record/index.ts'
import type { BanStore } from '../store/index.ts'

/**
 * Keeps bans in memory, gone on restart
 * @class
 */
export class MemoryBanStore implements BanStore {
  /**
   * Bans by zone, mode and value
   */
  private readonly records: Map<string, BanRecord>

  /**
   * Starts with nobody banned
   */
  public constructor() {
    this.records = new Map<string, BanRecord>()
  }

  /**
   * One text for a zone, mode and value
   * @param zone zone the ban applies to
   * @param mode what the ban is tied to
   * @param value the name or address
   */
  private static key(zone: string, mode: BanModeId, value: string): string {
    return `${zone}\n${String(mode)}\n${value}`
  }

  /**
   * The ban on a name or address, or null
   * @param zone zone the login is for
   * @param mode what the ban is tied to
   * @param value the name or address
   */
  public find(
    zone: string,
    mode: BanModeId,
    value: string,
  ): Promise<BanRecord | null> {
    return Promise.resolve(
      this.records.get(MemoryBanStore.key(zone, mode, value)) ?? null,
    )
  }

  /**
   * Saves a ban
   * @param record what to keep
   */
  public save(record: BanRecord): Promise<void> {
    this.records.set(
      MemoryBanStore.key(record.zone, record.mode, record.value),
      record,
    )

    return Promise.resolve()
  }

  /**
   * Deletes a ban
   * @param zone zone it applies to
   * @param mode what the ban is tied to
   * @param value the name or address
   */
  public remove(zone: string, mode: BanModeId, value: string): Promise<void> {
    this.records.delete(MemoryBanStore.key(zone, mode, value))

    return Promise.resolve()
  }
}
