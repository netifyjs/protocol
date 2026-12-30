/**
 * Ticks since the last report
 */
export type TickCounts = {
  /**
   * How long the latest ones took in ms
   */
  readonly ticks: readonly number[]

  /**
   * How many there were
   */
  readonly count: number
}

/**
 * Remembers how long ticks took
 * @class
 */
export class TickTimes {
  /**
   * Fewest ticks it keeps once there are plenty
   */
  private static readonly most: number = 4096

  /**
   * How long each tick took in ms
   */
  private ticks: number[]

  /**
   * Ticks since the last report
   */
  private count: number

  /**
   * Starts with none
   */
  public constructor() {
    this.ticks = []
    this.count = 0
  }

  /**
   * Takes note of a tick
   * @param duration how long it took in ms
   */
  public add(duration: number): void {
    const { most } = TickTimes
    if (this.ticks.length >= most * 2) this.ticks.splice(0, most)

    this.ticks.push(duration)
    this.count += 1
  }

  /**
   * Hands over the times and starts again
   */
  public take(): TickCounts {
    const { ticks, count } = this
    this.ticks = []
    this.count = 0

    return { ticks, count }
  }
}
