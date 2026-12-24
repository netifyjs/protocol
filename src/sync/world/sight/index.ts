import type { WorldEntry } from '../entry/index.ts'

/**
 * One entity as one viewer knows it
 * @class
 */
export class Sight {
  /**
   * The entity
   */
  public readonly entry: WorldEntry

  /**
   * Tick of the values sent last, or -1
   */
  public sent: number

  /**
   * Whether the client may have heard of it
   */
  public told: boolean

  /**
   * Tick of the full copy the client has, or -1
   */
  public known: number

  /**
   * Whether a full copy is on its way over the reliable lane
   */
  public coming: boolean

  /**
   * Tick it was last in view, or -1 once gone
   */
  public stamp: number

  /**
   * @param entry the entity
   * @param told whether the client may have heard of it
   * @param stamp tick it came into view
   */
  public constructor(entry: WorldEntry, told: boolean, stamp: number) {
    this.entry = entry
    this.sent = -1
    this.told = told
    this.known = -1
    this.coming = false
    this.stamp = stamp
  }
}
