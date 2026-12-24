import type { WorldObserver } from '../../world/observer/index.ts'
import type { Sightline } from '../../world/sightline/index.ts'

/**
 * What a world did in a second
 */
export type ProbedPulse = {
  /**
   * How long each tick took in ms
   */
  readonly ticks: readonly number[]

  /**
   * Ticks a second
   */
  readonly rate: number

  /**
   * Bytes of entity changes a second
   */
  readonly bytes: number
}

/**
 * Counts a world's ticks and bytes and nothing else
 * @class
 */
export class WorldPulse implements WorldObserver {
  /**
   * Everyone who watches the world
   */
  private readonly observers: Set<WorldObserver>

  /**
   * How long each tick took in ms
   */
  private ticks: number[]

  /**
   * Bytes since the last report
   */
  private bytes: number

  /**
   * Moment of the last report
   */
  private since: number

  /**
   * @param observers everyone who watches the world
   */
  public constructor(observers: Set<WorldObserver>) {
    this.observers = observers
    this.ticks = []
    this.bytes = 0
    this.since = performance.now()
    observers.add(this)
  }

  /**
   * Stops counting
   */
  public end(): void {
    this.observers.delete(this)
  }

  /**
   * Takes note of a tick
   * @param duration how long it took in ms
   */
  public ticked(duration: number): void {
    this.ticks.push(duration)
  }

  /**
   * Counts a frame
   * @param _sightline whose it is
   * @param body the packed changes
   */
  public sent(_sightline: Sightline, body: Uint8Array): void {
    this.bytes += body.length
  }

  /**
   * Counts since the last time
   */
  public take(): ProbedPulse {
    const now = performance.now()
    const scale = 1000 / Math.max(1, now - this.since)
    const { ticks, bytes } = this
    this.ticks = []
    this.bytes = 0
    this.since = now

    return { ticks, rate: ticks.length * scale, bytes: bytes * scale }
  }
}
