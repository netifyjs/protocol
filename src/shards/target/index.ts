/**
 * State every shard keeps a copy of
 */
export type SyncTarget<R> = {
  /**
   * What this shard hosts right now
   */
  snapshot(): unknown

  /**
   * Whether a shard's state is known
   * @param shard remote shard id
   */
  knows(shard: number): boolean

  /**
   * Takes a shard's answer to the snapshot
   * @param shard remote shard id
   * @param reply what it sent back
   */
  accept(shard: number, reply: R): void

  /**
   * Drops everything known about a shard
   * @param shard remote shard id
   */
  forget(shard: number): void
}
