import { Clock } from '../clock/index.ts'
import type { LimitStore } from '../limit/index.ts'

/**
 * Rate limit counts kept in this process
 * @class
 */
export class MemoryLimitStore implements LimitStore {
  /**
   * How often spent keys get cleared out, in ms
   */
  private static readonly sweepEvery: number = 10_000

  /**
   * Most keys kept in memory by default
   */
  public static readonly defaultMaxEntries: number = 100_000

  /**
   * When each key frees up again, in ms
   */
  private readonly due: Map<string, number>

  /**
   * Most keys kept in memory at once
   */
  private readonly maxEntries: number

  /**
   * When keys were last cleared out
   */
  private swept: number

  /**
   * Starts with nothing counted
   * @param maxEntries most keys kept in memory at once
   */
  public constructor(maxEntries: number = MemoryLimitStore.defaultMaxEntries) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error('Limit store size is invalid')
    }

    this.due = new Map<string, number>()
    this.maxEntries = maxEntries
    this.swept = 0
  }

  /**
   * Counts one packet against a key, true if it's within the limit
   * @param key who or what is counted
   * @param count most packets in a window
   * @param window how long a window lasts, in ms
   */
  public take(key: string, count: number, window: number): boolean {
    const now = Clock.now()
    if (now - this.swept >= MemoryLimitStore.sweepEvery) this.sweep(now)

    const interval = window / count
    const existing = this.due.get(key)
    const due = existing ?? now
    const start = due > now ? due : now
    if (start - now > window - interval + Clock.slack) return false

    if (existing === undefined && this.due.size >= this.maxEntries) {
      this.sweep(now)
      if (this.due.size >= this.maxEntries) {
        const oldest = this.due.keys().next().value
        if (oldest !== undefined) this.due.delete(oldest)
      }
    }

    this.due.set(key, start + interval)
    return true
  }

  /**
   * Drops every key that's free again
   * @param now the time, in ms
   */
  private sweep(now: number): void {
    this.swept = now

    for (const [key, due] of this.due) {
      if (due <= now) this.due.delete(key)
    }
  }
}
