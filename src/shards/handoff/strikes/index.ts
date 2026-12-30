import type { LimitStore } from '../../../guard/limit/index.ts'
import { MemoryLimitStore } from '../../../guard/memory/index.ts'

/**
 * Failed arrivals of each address
 * @class
 */
export class ArrivalStrikes {
  /**
   * Failed arrivals an address gets per window
   */
  private static readonly limit: number = 20

  /**
   * How long failures count and blocks last, in ms
   */
  private static readonly window: number = 10_000

  /**
   * Most blocked addresses kept at once
   */
  private static readonly maxBlocked: number = 100_000

  /**
   * Where failures are counted
   */
  private readonly store: LimitStore

  /**
   * When each blocked address is let back in, oldest first
   */
  private readonly blocked: Map<string, number>

  /**
   * @param store where failures are counted
   */
  public constructor(store: LimitStore) {
    this.store = store
    this.blocked = new Map<string, number>()
  }

  /**
   * Whether an address has failed too often
   * @param address where the player connects from
   */
  public isBlocked(address: string): boolean {
    if (this.blocked.size === 0) return false

    const until = this.blocked.get(MemoryLimitStore.sourceKey(address))
    return until !== undefined && until > performance.now()
  }

  /**
   * Counts a failed arrival
   * @param address where the player connected from
   */
  public async add(address: string): Promise<void> {
    if (address === '') return

    const key = MemoryLimitStore.sourceKey(address)
    const { limit, window } = ArrivalStrikes
    if (await this.store.take(key, limit, window)) return

    const now = performance.now()
    this.prune(now)
    this.blocked.delete(key)
    this.blocked.set(key, now + window)
  }

  /**
   * Drops blocks that are over, and the oldest one at capacity
   * @param now the time, in ms
   */
  private prune(now: number): void {
    for (const [key, until] of this.blocked) {
      const isFull = this.blocked.size >= ArrivalStrikes.maxBlocked
      if (until > now && !isFull) return

      this.blocked.delete(key)
    }
  }
}
