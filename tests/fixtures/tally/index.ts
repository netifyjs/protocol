import type { LogFields, Logger } from '@netifyjs/netify'

import {
  type CounterStore,
  MemoryCounterStore,
} from '../../../src/smartfox/pro/index.ts'

/**
 * A counter store a test can break
 * @class
 */
export class FlakyCounters implements CounterStore {
  /**
   * Whether every call fails
   */
  public broken: boolean

  /**
   * How long each hit takes in ms
   */
  public delay: number

  /**
   * Does the counting
   */
  private readonly counts: MemoryCounterStore

  /**
   * Starts working, with nothing counted
   */
  public constructor() {
    this.broken = false
    this.delay = 0
    this.counts = new MemoryCounterStore()
  }

  /**
   * Counts one more and gives the total so far
   * @param key what's being counted
   * @param window how long a count lasts in ms
   */
  public async hit(key: string, window: number): Promise<number> {
    if (this.delay > 0) await Bun.sleep(this.delay)
    if (this.broken) throw new Error('Store is unreachable')

    return this.counts.hit(key, Math.max(window, 60_000))
  }

  /**
   * Starts a count over
   * @param key what was being counted
   */
  public clear(key: string): Promise<void> {
    if (this.broken) return Promise.reject(new Error('Store is unreachable'))

    return this.counts.clear(key)
  }
}

/**
 * A logger that keeps what it's told
 * @class
 */
export class Notes implements Logger {
  /**
   * Every warning with the message of its error
   */
  public readonly warnings: string[]

  /**
   * Starts with nothing heard
   */
  public constructor() {
    this.warnings = []
  }

  /**
   * Ignores the noise
   */
  public debug(): void {
    return undefined
  }

  /**
   * Keeps one warning
   * @param fields context with the error
   * @param message what went wrong
   */
  public warn(fields: LogFields, message: string): void {
    const err = fields['err']

    this.warnings.push(
      `${message}: ${err instanceof Error ? err.message : 'unknown'}`,
    )
  }
}
