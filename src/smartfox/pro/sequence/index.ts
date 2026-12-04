/**
 * Hands out ids that never repeat
 * @class
 */
export class Sequence {
  /**
   * The id handed out next
   */
  private following: number

  /**
   * Distance between two ids
   */
  private readonly step: number

  /**
   * Starts at 1 on a lone shard
   * @param shard this shard
   * @param count number of shards sharing the ids
   */
  public constructor(shard = 0, count = 1) {
    this.following = count + shard
    this.step = count
  }

  /**
   * A fresh id
   */
  public next(): number {
    const id = this.following
    this.following += this.step

    return id
  }
}
