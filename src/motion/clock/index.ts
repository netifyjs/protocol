/**
 * Plays the world back a little late and at an even pace
 * @class
 */
export class PlaybackClock {
  /**
   * Arrivals it judges the connection by
   */
  private static readonly span: number = 64

  /**
   * Drift in ms that makes it skip
   */
  private static readonly skip: number = 250

  /**
   * Most it speeds up or slows down by
   */
  private static readonly bend: number = 0.1

  /**
   * Fixed delay in ms, or null
   */
  private readonly delay: number | null

  /**
   * How late the last arrivals were
   */
  private readonly late: Float64Array

  /**
   * Arrivals so far
   */
  private arrivals: number

  /**
   * How late the quickest arrival was
   */
  private quickest: number

  /**
   * How far arrivals stray from it in ms
   */
  private jitter: number

  /**
   * Time between two ticks in ms
   */
  private gap: number

  /**
   * Tick of the newest arrival
   */
  private tick: number

  /**
   * World time of the newest arrival
   */
  private newest: number

  /**
   * World time of the tick before that
   */
  private previous: number

  /**
   * World time being shown
   */
  private shown: number

  /**
   * Local time of the last step, or null
   */
  private stepped: number | null

  /**
   * @param delay fixed delay in ms, or null
   */
  public constructor(delay: number | null) {
    this.delay = delay
    this.late = new Float64Array(PlaybackClock.span)
    this.arrivals = 0
    this.quickest = 0
    this.jitter = 0
    this.gap = 0
    this.tick = 0
    this.newest = 0
    this.previous = 0
    this.shown = 0
    this.stepped = null
  }

  /**
   * World time being shown in ms
   */
  public get time(): number {
    return Math.min(this.shown, this.newest)
  }

  /**
   * How far behind the newest tick it aims to be in ms
   */
  public get behind(): number {
    return this.delay ?? this.gap * 2 + this.jitter
  }

  /**
   * World time of the tick before the newest one
   */
  public get before(): number {
    return this.previous
  }

  /**
   * Oldest world time it could still show
   */
  public get oldest(): number {
    return Math.max(this.shown, this.newest - this.behind - PlaybackClock.skip)
  }

  /**
   * Takes note of a tick
   * @param tick the tick
   * @param time its world time
   * @param now local time in ms
   */
  public arrive(tick: number, time: number, now: number): void {
    if (this.arrivals > 0) {
      if (tick <= this.tick || time < this.newest) return

      const gap = (time - this.newest) / (tick - this.tick)
      this.gap = this.gap === 0 ? gap : this.gap + (gap - this.gap) / 8
      this.previous =
        tick === this.tick + 1
          ? this.newest
          : Math.max(this.newest, time - this.gap)
    }

    if (this.arrivals === 0) {
      this.previous = time
      this.shown = time
    }

    const lateness = now - time
    const { span } = PlaybackClock
    this.late[this.arrivals % span] = lateness
    this.arrivals += 1
    this.tick = tick
    this.newest = time

    this.quickest = lateness
    for (let index = Math.min(this.arrivals, span) - 1; index >= 0; index--) {
      this.quickest = Math.min(this.quickest, this.late[index] ?? lateness)
    }

    this.jitter = Math.max(this.jitter * 0.98, lateness - this.quickest)
  }

  /**
   * Moves on to the next picture
   * @param now local time in ms
   */
  public step(now: number): number {
    if (this.arrivals === 0 || !Number.isFinite(now)) return this.shown

    const target = now - this.quickest - this.behind
    const passed = this.stepped === null ? 0 : now - this.stepped
    const drift = target - this.shown - passed
    if (this.stepped === null || Math.abs(drift) > PlaybackClock.skip) {
      this.shown = target
    } else if (passed > 0) {
      const { bend } = PlaybackClock
      const pull = Math.max(-bend, Math.min(bend, drift / 200))
      this.shown += passed * (1 + pull)
    }

    this.stepped = now
    return this.shown
  }

  /**
   * Starts over with another world
   */
  public reset(): void {
    this.arrivals = 0
    this.jitter = 0
    this.gap = 0
    this.stepped = null
  }
}
