import type { WorldEntry } from '../entry/index.ts'

/**
 * Packed update set aside while another one is in use
 * @class
 */
export class WorldPart {
  /**
   * Tick it's for
   */
  public tick: number

  /**
   * Tick it counts from
   */
  public since: number

  /**
   * Its first byte
   */
  private at: number

  /**
   * Bytes in it
   */
  private size: number

  /**
   * Bit for each field in it
   */
  private mask: number

  /**
   * Starts empty
   */
  public constructor() {
    this.tick = 0
    this.since = 0
    this.at = 0
    this.size = 0
    this.mask = 0
  }

  /**
   * Trades places with the one in use
   * @param entry entity both are for
   */
  public swap(entry: WorldEntry): void {
    const { tick, since, at, size, mask } = this
    this.tick = entry.partTick
    this.since = entry.partSince
    this.at = entry.partAt
    this.size = entry.partSize
    this.mask = entry.partMask

    entry.partTick = tick
    entry.partSince = since
    entry.partAt = at
    entry.partSize = size
    entry.partMask = mask
  }
}
