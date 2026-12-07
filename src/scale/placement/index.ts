import { ShardMap, ShardSlots, type ShardLink } from '@netifyjs/netify'

/**
 * Picks the shard a named scope lives on
 * @param scope a zone, an application or a room
 */
export type PlacementRule = (scope: string) => number

/**
 * Decides which shard owns each named scope
 * @class
 */
export class Placement {
  /**
   * This shard
   */
  public readonly shard: number

  /**
   * Link between the shards
   */
  private readonly link: ShardLink

  /**
   * Shards on a fixed link, or null if they come and go
   */
  private readonly fixedCount: number | null

  /**
   * Fixed choice of shard, or null to follow the slots
   */
  private readonly rule: PlacementRule | null

  /**
   * Slots that move between shards, or null for a fixed rule
   */
  private readonly slots: ShardSlots | null

  /**
   * @param link names this shard
   * @param rule fixed choice of shard, or null
   * @param slots moving slots, or null
   */
  private constructor(
    link: ShardLink,
    rule: PlacementRule | null,
    slots: ShardSlots | null,
  ) {
    this.shard = link.id
    this.link = link
    this.fixedCount = link.isDynamic ? null : link.count
    this.rule = rule
    this.slots = slots
  }

  /**
   * Placement that follows slots as they move between shards
   * @param link names this shard
   * @param slots where each scope's slot lives
   */
  public static moving(link: ShardLink, slots: ShardSlots): Placement {
    return new Placement(link, null, slots)
  }

  /**
   * Placement that never moves, a hash of the name by default
   * @param link names this shard and counts the rest
   * @param rule a map or a function
   */
  public static of(
    link: ShardLink,
    rule: ShardMap | PlacementRule | null = null,
  ): Placement {
    const count = link.count
    if (rule instanceof ShardMap && rule.count !== count) {
      throw new RangeError('Shard count is invalid')
    }

    if (rule instanceof ShardMap && link.isDynamic) {
      throw new RangeError('Shard map needs fixed shards')
    }

    const map =
      rule instanceof ShardMap
        ? rule
        : new ShardMap({
            /**
             * One slot per shard
             */
            count,
          })
    return new Placement(
      link,
      typeof rule === 'function'
        ? rule
        : (scope: string): number => map.shardOf(scope),
      null,
    )
  }

  /**
   * Number of shards
   */
  public get count(): number {
    return this.link.count
  }

  /**
   * Whether scopes can move between shards
   */
  public get moves(): boolean {
    return this.slots !== null
  }

  /**
   * The shard a scope lives on, or null while it's between shards
   * @param scope a zone, an application or a room
   */
  public ownerOf(scope: string): number | null {
    if (this.slots !== null) {
      const slot = ShardSlots.slotOf(scope)
      if (this.slots.holds(slot) && !this.slots.serves(slot)) return null

      return this.slots.ownerOfSlot(slot)
    }

    const shard = this.rule?.(scope) ?? this.shard
    if (!this.isShard(shard)) throw new RangeError('Shard is invalid')

    return shard
  }

  /**
   * Whether a scope lives on this shard and isn't frozen for a move
   * @param scope a zone, an application or a room
   */
  public owns(scope: string): boolean {
    return this.ownerOf(scope) === this.shard
  }

  /**
   * Stops following the slots
   */
  public close(): void {
    this.slots?.close()
  }

  /**
   * Stops following the slots and waits for them to move away or the timeout
   * @param timeout most milliseconds to wait, 30000 by default
   */
  public async drain(timeout?: number): Promise<void> {
    if (this.slots === null) return

    await this.slots.drain(timeout)
    this.slots.close()
  }

  /**
   * Whether a rule gave a shard that exists
   * @param shard what the rule gave
   */
  private isShard(shard: number): boolean {
    if (this.fixedCount !== null) {
      return Number.isInteger(shard) && shard >= 0 && shard < this.fixedCount
    }

    return Number.isInteger(shard) && this.link.has(shard)
  }
}
