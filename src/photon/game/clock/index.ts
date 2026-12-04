import { ServerClock } from '../../tcp/clock/index.ts'

/**
 * A task waiting for its time
 */
export type Alarm = {
  /**
   * Calls it off
   */
  cancel(): void
}

/**
 * Tells the time and runs tasks later
 */
export type Clock = {
  /**
   * Clock time in ms
   */
  now(): number

  /**
   * Runs a task once
   * @param delay how long to wait in ms
   * @param task what to run
   */
  after(delay: number, task: () => void): Alarm

  /**
   * Runs a task again and again
   * @param period ms between runs
   * @param task what to run
   */
  every(period: number, task: () => void): Alarm
}

/**
 * A timer of the runtime that can be called off
 * @class
 */
export class WallAlarm implements Alarm {
  /**
   * The timer underneath
   */
  private readonly timer: Timer

  /**
   * @param timer the timer underneath
   */
  public constructor(timer: Timer) {
    this.timer = timer
  }

  /**
   * Calls it off
   */
  public cancel(): void {
    clearTimeout(this.timer)
  }
}

/**
 * The machine's own clock
 * @class
 */
export class WallClock implements Clock {
  /**
   * Longest delay a timer can hold in ms
   */
  private static readonly LONGEST: number = 2 ** 31 - 1

  /**
   * Clock time in ms
   */
  public now(): number {
    return Date.now()
  }

  /**
   * Runs a task once
   * @param delay how long to wait in ms
   * @param task what to run
   */
  public after(delay: number, task: () => void): Alarm {
    const timer = setTimeout(task, this.bounded(delay))
    timer.unref()

    return new WallAlarm(timer)
  }

  /**
   * Runs a task again and again
   * @param period ms between runs
   * @param task what to run
   */
  public every(period: number, task: () => void): Alarm {
    const timer = setInterval(task, this.bounded(period))
    timer.unref()

    return new WallAlarm(timer)
  }

  /**
   * A delay the runtime's timers can hold
   * @param delay how long to wait in ms
   */
  private bounded(delay: number): number {
    return Math.min(Math.max(0, delay), WallClock.LONGEST)
  }
}

/**
 * Stamps ping answers with a Game Server's own clock
 * @class
 */
export class StampClock extends ServerClock {
  /**
   * Tells the time
   */
  private readonly clock: Clock

  /**
   * @param clock tells the time
   */
  public constructor(clock: Clock) {
    super()

    this.clock = clock
  }

  /**
   * Clock time in ms as a 32 bit number
   */
  public override now(): number {
    return this.clock.now() | 0
  }
}
