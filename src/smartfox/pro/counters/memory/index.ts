import type { CounterStore } from '../store/index.ts'

/**
 * One count and the time it runs out
 */
type Count = {
  /**
   * Hits so far
   */
  total: number

  /**
   * Clock time it ends in ms
   */
  readonly until: number
}

/**
 * Keeps counts for as long as the server runs
 * @class
 */
export class MemoryCounterStore implements CounterStore {
  /**
   * Fewest counts held before stale ones are looked for
   */
  private static readonly floor: number = 1024

  /**
   * Counts by key
   */
  private readonly counts: Map<string, Count>

  /**
   * Size at which stale counts are next thrown out
   */
  private ceiling: number

  /**
   * Starts with nothing counted
   */
  public constructor() {
    this.counts = new Map<string, Count>()
    this.ceiling = MemoryCounterStore.floor
  }

  /**
   * Counts one more and gives the total so far
   * @param key what's being counted
   * @param window how long a count lasts from its first hit in ms
   * @param now clock time in ms
   */
  public hit(
    key: string,
    window: number,
    now: number = Date.now(),
  ): Promise<number> {
    const count = this.counts.get(key)
    if (count !== undefined && count.until > now) {
      count.total += 1
      return Promise.resolve<number>(count.total)
    }

    if (this.counts.size >= this.ceiling) this.sweep(now)
    this.counts.set(key, { total: 1, until: now + window })

    return Promise.resolve<number>(1)
  }

  /**
   * Starts a count over
   * @param key what was being counted
   */
  public clear(key: string): Promise<void> {
    this.counts.delete(key)

    return Promise.resolve()
  }

  /**
   * Throws out every count that ran out
   * @param now clock time in ms
   */
  private sweep(now: number): void {
    for (const [key, count] of this.counts) {
      if (count.until <= now) this.counts.delete(key)
    }

    this.ceiling = Math.max(MemoryCounterStore.floor, this.counts.size * 2)
  }
}
