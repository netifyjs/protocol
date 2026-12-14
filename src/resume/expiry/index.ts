import type { ResumeEntry } from '../entry/index.ts'

/**
 * Shared expiry sweeper for parked resumable sessions
 * @class
 */
export class ResumeExpiry<U = unknown> {
  /**
   * Maximum signed 32-bit timer delay in milliseconds
   */
  public static readonly maxTimeoutMs: number = 2_147_483_647

  /**
   * Detached entries awaiting reconnection or expiry
   */
  private readonly parkedEntries: Set<ResumeEntry<U>>

  /**
   * Purges an expired entry from indexes and buffers
   */
  private readonly onPurge: (entry: ResumeEntry<U>) => void

  /**
   * Delivers the expiry callback for a purged entry
   */
  private readonly onNotify: (entry: ResumeEntry<U>) => void

  /**
   * Bound sweeper callback for the shared expiry timer
   */
  private readonly sweepCallback: () => void

  /**
   * Single shared expiry sweeper timer, or null
   */
  private timer: ReturnType<typeof setTimeout> | null

  /**
   * Monotonic deadline the shared timer is armed for
   */
  private nextExpiry: number

  /**
   * Whether the owner has been closed
   */
  private closed: boolean

  /**
   * @param onPurge removes an expired entry from state tables
   * @param onNotify invokes the user expiry hook
   */
  public constructor(
    onPurge: (entry: ResumeEntry<U>) => void,
    onNotify: (entry: ResumeEntry<U>) => void,
  ) {
    this.parkedEntries = new Set<ResumeEntry<U>>()
    this.onPurge = onPurge
    this.onNotify = onNotify
    this.sweepCallback = (): void => {
      this.sweep()
    }
    this.timer = null
    this.nextExpiry = Number.POSITIVE_INFINITY
    this.closed = false
  }

  /**
   * Detached sessions currently waiting for reconnection
   */
  public get count(): number {
    return this.parkedEntries.size
  }

  /**
   * Parks an entry under its deadline and arms the shared timer
   * @param entry detached session record
   * @param deadline monotonic expiry timestamp in milliseconds
   */
  public park(entry: ResumeEntry<U>, deadline: number): void {
    entry.expiresAt = deadline
    this.parkedEntries.add(entry)
    this.armTimer(deadline)
  }

  /**
   * Removes an entry from the parked set and cancels the timer if empty
   * @param entry session record leaving the parked state
   */
  public unpark(entry: ResumeEntry<U>): void {
    this.parkedEntries.delete(entry)
    if (this.parkedEntries.size === 0) this.clearTimer()
  }

  /**
   * Evicts expired parked entries and reschedules the shared timer
   */
  public sweep(): void {
    this.timer = null
    this.nextExpiry = Number.POSITIVE_INFINITY

    if (this.closed || this.parkedEntries.size === 0) return

    const now = performance.now()
    let earliest = Number.POSITIVE_INFINITY
    let expired: ResumeEntry<U>[] | null = null

    for (const entry of this.parkedEntries) {
      if (entry.expiresAt <= now) {
        this.parkedEntries.delete(entry)
        this.onPurge(entry)
        if (expired === null) expired = [entry]
        else expired.push(entry)
      } else {
        earliest = entry.expiresAt
        break
      }
    }

    if (earliest < Number.POSITIVE_INFINITY) {
      this.armTimer(Math.max(earliest, now + 1))
    }

    if (expired !== null) {
      for (const entry of expired) {
        this.onNotify(entry)
      }
    }
  }

  /**
   * Marks the sweeper closed, cancels any timer and drops parked entries
   */
  public close(): void {
    this.closed = true
    this.clearTimer()
    this.parkedEntries.clear()
  }

  /**
   * Arms or pulls forward the shared expiry sweeper timer
   * @param deadline monotonic timestamp in milliseconds
   */
  private armTimer(deadline: number): void {
    if (this.timer !== null && deadline >= this.nextExpiry) return

    if (this.timer !== null) clearTimeout(this.timer)

    this.nextExpiry = deadline
    const delay = Math.min(
      ResumeExpiry.maxTimeoutMs,
      Math.max(0, Math.ceil(deadline - performance.now())),
    )
    const timer = setTimeout(this.sweepCallback, delay)
    timer.unref()
    this.timer = timer
  }

  /**
   * Cancels the shared expiry sweeper timer
   */
  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }

    this.nextExpiry = Number.POSITIVE_INFINITY
  }
}
