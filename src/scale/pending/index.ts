import { Batch } from '../batch/index.ts'
import type { Courier } from '../courier/index.ts'

/**
 * Hears about sessions whose bytes couldn't leave
 * @param shard where they were going
 * @param ids the sessions
 */
export type PendingLoss = (shard: number, ids: readonly number[]) => void

/**
 * Session bytes held for the end of the turn, one batch per shard
 * @class
 */
export class Pending {
  /**
   * Bytes a batch may hold before it leaves early
   */
  private static readonly limit: number = 256 * 1024

  /**
   * Room a new batch starts with
   */
  private static readonly start: number = 4096

  /**
   * Carries the batches
   */
  private readonly courier: Courier

  /**
   * Short topic name the batches go out on
   */
  private readonly name: string

  /**
   * Told about bytes that were dropped
   */
  private readonly lost: PendingLoss

  /**
   * Batches by shard
   */
  private readonly batches: Map<number, Batch>

  /**
   * Shards with bytes waiting
   */
  private readonly waiting: Set<number>

  /**
   * Sends every waiting batch
   */
  private readonly releaser: () => void

  /**
   * Sends one shard's batch ahead of anything else bound there
   */
  private readonly early: (shard: number) => void

  /**
   * @param courier carries the batches
   * @param name short topic name they go out on
   * @param lost told about bytes that were dropped
   */
  private constructor(courier: Courier, name: string, lost: PendingLoss) {
    this.courier = courier
    this.name = name
    this.lost = lost
    this.batches = new Map<number, Batch>()
    this.waiting = new Set<number>()
    this.releaser = (): void => {
      for (const shard of this.waiting) this.release(shard)
    }
    this.early = (shard: number): void => {
      if (this.waiting.has(shard)) this.release(shard)
    }

    courier.before(this.early)
  }

  /**
   * Holds bytes for one topic
   * @param courier carries the batches
   * @param name short topic name they go out on
   * @param lost told about bytes that were dropped
   */
  public static of(courier: Courier, name: string, lost: PendingLoss): Pending {
    return new Pending(courier, name, lost)
  }

  /**
   * Keeps a session's bytes for the end of the turn, or sends them alone to a shard that's behind
   * @param shard where they go
   * @param id the session
   * @param source holds whole frames, copied before this returns
   * @param start where they begin
   * @param size how many bytes they take
   */
  public hold(
    shard: number,
    id: number,
    source: Uint8Array,
    start: number,
    size: number,
  ): void {
    if (!this.courier.clear(shard)) {
      this.release(shard)

      const alone = Batch.one(id, source, start, size)
      if (!this.courier.sendBytes(shard, this.name, alone)) {
        this.lost(shard, [id])
      }

      return
    }

    let batch = this.batches.get(shard)
    if (batch === undefined) {
      batch = Batch.of(Pending.start)
      this.batches.set(shard, batch)
    }

    const full = batch.size + batch.cost(id, size) > Pending.limit
    if (full && batch.size > 0) this.release(shard)

    if (this.waiting.size === 0) queueMicrotask(this.releaser)
    this.waiting.add(shard)
    batch.add(id, source, start, size)

    if (batch.size >= Pending.limit) this.release(shard)
  }

  /**
   * Sends every waiting batch now
   */
  public settle(): void {
    this.releaser()
  }

  /**
   * Forgets what's held for a shard that dropped
   * @param shard the one that dropped
   */
  public drop(shard: number): void {
    this.waiting.delete(shard)
    this.batches.delete(shard)
  }

  /**
   * Sends one shard's waiting bytes
   * @param shard where they go
   */
  private release(shard: number): void {
    this.waiting.delete(shard)

    const batch = this.batches.get(shard)
    if (batch === undefined || batch.size === 0) return

    const taken = batch.take()
    if (!this.courier.sendBytes(shard, this.name, taken.bytes)) {
      this.lost(shard, taken.ids)
    }
  }
}
