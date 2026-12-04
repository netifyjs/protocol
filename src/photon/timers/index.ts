/**
 * Timers a server owns and stops together
 * @class
 */
export class Timers {
  /**
   * Everything still waiting to fire
   */
  private readonly pending: Set<Timer>

  /**
   * Starts with nothing scheduled
   */
  public constructor() {
    this.pending = new Set<Timer>()
  }

  /**
   * Runs a task once, later
   * @param delay how long to wait in ms
   * @param task what to run
   */
  public after(delay: number, task: () => void): Timer {
    const timer = setTimeout((): void => {
      this.pending.delete(timer)
      task()
    }, delay)

    timer.unref()
    this.pending.add(timer)
    return timer
  }

  /**
   * Runs a task again and again
   * @param period time between runs in ms
   * @param task what to run
   */
  public every(period: number, task: () => void): Timer {
    const timer = setInterval(task, period)

    timer.unref()
    this.pending.add(timer)
    return timer
  }

  /**
   * Stops one timer
   * @param timer what to stop, or null
   */
  public cancel(timer: Timer | null): void {
    if (timer === null) return

    clearTimeout(timer)
    this.pending.delete(timer)
  }

  /**
   * Stops every timer
   */
  public shutdown(): void {
    for (const timer of this.pending) {
      clearTimeout(timer)
    }

    this.pending.clear()
  }
}
