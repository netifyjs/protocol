/**
 * Milliseconds read once for a whole burst of packets
 * @class
 */
export class Clock {
  /**
   * Rounding error forgiven between two times, in ms
   */
  public static readonly slack: number = 1e-6

  /**
   * The time this burst started, or -1
   */
  private static cached = -1

  /**
   * Forgets the time once the burst is over
   */
  private static readonly reset = (): void => {
    Clock.cached = -1
  }

  /**
   * The time this burst started, in ms
   */
  public static now(): number {
    const cached = Clock.cached
    if (cached >= 0) return cached

    const now = performance.now()

    Clock.cached = now
    queueMicrotask(Clock.reset)
    return now
  }
}
