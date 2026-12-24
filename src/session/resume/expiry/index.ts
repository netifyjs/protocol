import type { ResumeCarrier } from '../carrier/index.ts'

/**
 * Ends dropped sessions nobody came back for
 * @class
 */
export class ResumeExpiry {
  /**
   * Milliseconds a dropped session waits
   */
  private readonly timeout: number

  /**
   * Deadline of each waiting session, soonest first
   */
  private readonly waiting: Map<ResumeCarrier, number>

  /**
   * Waiting sessions that never said who they are, oldest first
   */
  private readonly guests: Set<ResumeCarrier>

  /**
   * Fires for the next one, or null
   */
  private timer: ReturnType<typeof setTimeout> | null

  /**
   * @param timeout milliseconds a dropped session waits
   */
  public constructor(timeout: number) {
    this.timeout = timeout
    this.waiting = new Map<ResumeCarrier, number>()
    this.guests = new Set<ResumeCarrier>()
    this.timer = null
  }

  /**
   * How many sessions are waiting
   */
  public get size(): number {
    return this.waiting.size
  }

  /**
   * Session that has waited longest, or null
   */
  public get oldest(): ResumeCarrier | null {
    for (const carrier of this.waiting.keys()) return carrier

    return null
  }

  /**
   * Session to give up first, or null
   */
  public get least(): ResumeCarrier | null {
    for (const carrier of this.guests) {
      if (carrier.session.user === null) return carrier

      this.guests.delete(carrier)
    }

    return this.oldest
  }

  /**
   * Starts the clock on a session
   * @param carrier session that dropped
   */
  public add(carrier: ResumeCarrier): void {
    this.waiting.delete(carrier)
    this.waiting.set(carrier, performance.now() + this.timeout)
    if (carrier.session.user === null) this.guests.add(carrier)

    if (this.timer === null) this.arm(this.timeout)
  }

  /**
   * Stops the clock on a session
   * @param carrier session that came back or ended
   */
  public delete(carrier: ResumeCarrier): void {
    this.waiting.delete(carrier)
    this.guests.delete(carrier)
    if (this.waiting.size > 0 || this.timer === null) return

    clearTimeout(this.timer)
    this.timer = null
  }

  /**
   * Ends whoever ran out of time
   */
  private sweep(): void {
    this.timer = null

    const now = performance.now()
    for (const [carrier, deadline] of this.waiting) {
      if (deadline > now) {
        this.arm(deadline - now)
        return
      }

      this.waiting.delete(carrier)
      this.guests.delete(carrier)
      carrier.expire()
    }
  }

  /**
   * Plans the next sweep
   * @param delay milliseconds from now
   */
  private arm(delay: number): void {
    if (this.timer !== null) clearTimeout(this.timer)

    this.timer = setTimeout(
      (): void => {
        this.sweep()
      },
      Math.max(1, Math.ceil(delay)),
    )
    this.timer.unref()
  }
}
