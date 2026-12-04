import { ShardMap, type ShardLink } from '@netifyjs/netify'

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
   * Number of shards
   */
  public readonly count: number

  /**
   * Picks the shard for a scope
   */
  private readonly rule: PlacementRule

  /**
   * @param shard this shard
   * @param count number of shards
   * @param rule picks the shard for a scope
   */
  private constructor(shard: number, count: number, rule: PlacementRule) {
    this.shard = shard
    this.count = count
    this.rule = rule
  }

  /**
   * Placement over a link's shards
   * @param link names this shard and counts the rest
   * @param rule a map or a function, a hash of the name by default
   */
  public static of(
    link: ShardLink,
    rule: ShardMap | PlacementRule | null = null,
  ): Placement {
    const map =
      rule instanceof ShardMap
        ? rule
        : new ShardMap({
            /**
             * One slot per shard
             */
            count: link.count,
          })
    if (map.count !== link.count) throw new RangeError('Shard count is invalid')

    return new Placement(
      link.id,
      link.count,
      typeof rule === 'function'
        ? rule
        : (scope: string): number => map.shardOf(scope),
    )
  }

  /**
   * The shard a scope lives on
   * @param scope a zone, an application or a room
   */
  public ownerOf(scope: string): number {
    const shard = this.rule(scope)
    if (!Number.isInteger(shard) || shard < 0 || shard >= this.count) {
      throw new RangeError('Shard is invalid')
    }

    return shard
  }

  /**
   * Whether a scope lives on this shard
   * @param scope a zone, an application or a room
   */
  public owns(scope: string): boolean {
    return this.ownerOf(scope) === this.shard
  }
}
