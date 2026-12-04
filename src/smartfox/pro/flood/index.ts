import type { Offender } from '../counters/offender/index.ts'
import type { CounterStore } from '../counters/store/index.ts'
import { Escalation, type EscalationOptions } from '../escalation/index.ts'

/**
 * How much chat one user may send
 */
export type FloodOptions = EscalationOptions & {
  /**
   * Shortest time between two lines in ms, 1000 by default
   */
  readonly gap?: number

  /**
   * Lines in a row that may come faster, 5 by default
   */
  readonly tolerance?: number

  /**
   * Times in a row the same line may come, 10 by default
   */
  readonly repeats?: number

  /**
   * Whether lines are also counted in the zone's counter store, off by default
   */
  readonly shared?: boolean
}

/**
 * One user's recent chat
 */
type Tally = {
  /**
   * Time of their last line
   */
  last: number

  /**
   * Lines in a row that came too fast
   */
  fast: number

  /**
   * Their last line
   */
  text: string

  /**
   * Times in a row they sent it
   */
  repeats: number
}

/**
 * Spots users who chat too fast or repeat themselves
 * @class
 */
export class FloodGuard {
  /**
   * What flooding earns unless the options say otherwise
   */
  public static readonly defaults: EscalationOptions = {
    warningMessage: 'No flooding allowed!)',
  }

  /**
   * What flooding earns
   */
  public readonly escalation: Escalation

  /**
   * Whether lines are also counted in the zone's counter store
   */
  public readonly shared: boolean

  /**
   * Shortest time between two lines in ms
   */
  private readonly gap: number

  /**
   * Lines in a row that may come faster
   */
  private readonly tolerance: number

  /**
   * Times in a row the same line may come
   */
  private readonly repeats: number

  /**
   * Recent chat by user id
   */
  private readonly tallies: Map<number, Tally>

  /**
   * @param options how much chat one user may send
   */
  public constructor(options: FloodOptions) {
    const reason = FloodGuard.refusal(options)
    if (reason !== null) throw new RangeError(reason)

    this.escalation = new Escalation(options, 'Flooding', FloodGuard.defaults)
    this.shared = options.shared ?? false
    this.gap = options.gap ?? 1000
    this.tolerance = options.tolerance ?? 5
    this.repeats = options.repeats ?? 10
    this.tallies = new Map<number, Tally>()
  }

  /**
   * Why the options can't be used, or null
   * @param options how much chat one user may send
   */
  private static refusal(options: FloodOptions): string | null {
    if (!((options.gap ?? 1000) >= 0)) return 'Gap is invalid'
    if (!((options.tolerance ?? 5) >= 0)) return 'Tolerance is invalid'
    if (!((options.repeats ?? 10) >= 1)) return 'Repeat limit is invalid'

    return null
  }

  /**
   * Counts one line and says whether it's flooding
   * @param user id of who sent it
   * @param text what they sent
   * @param now current time in ms
   */
  public floods(
    user: number,
    text: string,
    now: number = performance.now(),
  ): boolean {
    const tally = this.tallies.get(user)
    if (tally === undefined) {
      this.tallies.set(user, { last: now, fast: 0, text, repeats: 1 })
      return false
    }

    tally.fast = now - tally.last < this.gap ? tally.fast + 1 : 0
    tally.repeats = text === tally.text ? tally.repeats + 1 : 1
    tally.last = now
    tally.text = text

    const flooding = tally.fast > this.tolerance || tally.repeats > this.repeats
    if (flooding) {
      tally.fast = 0
      tally.repeats = 0
    }

    return flooding
  }

  /**
   * Counts one line in a store and says whether it's flooding
   * @param store where lines are counted
   * @param offender who sent it
   * @param text what they sent
   */
  public async counts(
    store: CounterStore,
    offender: Offender,
    text: string,
  ): Promise<boolean> {
    const window = Math.max(this.gap, 1) * (this.tolerance + 1)
    const rate = offender.counter('flooding:rate')
    const repeat = offender.counter(
      `flooding:repeat:${Bun.hash(text).toString(36)}`,
    )

    const [lines, repeated] = await Promise.all([
      this.gap > 0 ? store.hit(rate, window) : 0,
      store.hit(repeat, window),
    ])
    if (lines <= this.tolerance + 1 && repeated <= this.repeats) return false

    await Promise.all([store.clear(rate), store.clear(repeat)])
    return true
  }

  /**
   * Drops what's known about a user
   * @param user id of who left
   */
  public forget(user: number): void {
    this.tallies.delete(user)
    this.escalation.forget(user)
  }
}
