import type { Offender } from '../counters/offender/index.ts'
import type { CounterStore } from '../counters/store/index.ts'
import { Penalty } from '../penalty/index.ts'

/**
 * How rule breaking climbs from a warning to a ban
 */
export type EscalationOptions = {
  /**
   * Warnings before a kick, 2 for flooding and 3 for swearing by default
   */
  readonly warnings?: number

  /**
   * What a warned user reads
   */
  readonly warningMessage?: string

  /**
   * What a kicked user reads
   */
  readonly kickMessage?: string

  /**
   * Kicks let off before a ban, 3 by default and null for never
   */
  readonly banAfter?: number | null

  /**
   * How far back kicks count in ms, an hour by default
   */
  readonly banWithin?: number

  /**
   * What a banned user reads
   */
  readonly banMessage?: string

  /**
   * How long a ban lasts in ms, null for good
   */
  readonly banFor?: number | null
}

/**
 * Remembers who was warned and kicked, and decides what comes next
 * @class
 */
export class Escalation {
  /**
   * Rule name inside counter keys
   */
  private readonly rule: string

  /**
   * Warnings before a kick
   */
  private readonly warnings: number

  /**
   * What a warned user reads
   */
  private readonly warningMessage: string

  /**
   * What a kicked user reads
   */
  private readonly kickMessage: string

  /**
   * Kicks let off before a ban, or null
   */
  private readonly banAfter: number | null

  /**
   * How far back kicks count in ms
   */
  private readonly banWithin: number

  /**
   * What a banned user reads
   */
  private readonly banMessage: string

  /**
   * How long a ban lasts in ms, null for good
   */
  private readonly banFor: number | null

  /**
   * Warnings so far by user id
   */
  private readonly warned: Map<number, number>

  /**
   * Times of recent kicks by lowercase name
   */
  private readonly kicks: Map<string, number[]>

  /**
   * @param options how it climbs
   * @param rule what was broken, for the default texts
   * @param defaults what the rule uses for options left out
   */
  public constructor(
    options: EscalationOptions,
    rule: string,
    defaults: EscalationOptions = {},
  ) {
    const lower = rule.toLowerCase()

    this.rule = lower
    this.warnings = options.warnings ?? defaults.warnings ?? 2
    this.warningMessage =
      options.warningMessage ?? defaults.warningMessage ?? `${rule} warning`
    this.kickMessage =
      options.kickMessage ?? defaults.kickMessage ?? `Kicked for ${lower}`
    this.banAfter =
      options.banAfter !== undefined
        ? options.banAfter
        : defaults.banAfter !== undefined
          ? defaults.banAfter
          : 3
    this.banWithin = options.banWithin ?? defaults.banWithin ?? 3_600_000
    this.banMessage =
      options.banMessage ?? defaults.banMessage ?? `Banned for ${lower}`
    this.banFor = options.banFor ?? defaults.banFor ?? null
    this.warned = new Map<number, number>()
    this.kicks = new Map<string, number[]>()
  }

  /**
   * Counts one offence and says what it earns
   * @param user id of who did it
   * @param name their name
   * @param now clock time in ms
   */
  public strike(user: number, name: string, now: number = Date.now()): Penalty {
    const warned = this.warned.get(user) ?? 0
    if (warned < this.warnings) {
      this.warned.set(user, warned + 1)
      return Penalty.warn(this.warningMessage)
    }

    this.warned.delete(user)

    const key = name.toLowerCase()
    const recent = (this.kicks.get(key) ?? []).filter(
      (at: number): boolean => now - at < this.banWithin,
    )
    recent.push(now)

    if (this.banAfter !== null && recent.length > this.banAfter) {
      this.kicks.delete(key)
      return Penalty.ban(this.banMessage, this.banFor)
    }

    this.kicks.set(key, recent)
    return Penalty.kick(this.kickMessage)
  }

  /**
   * Counts one offence in a store and says what it earns
   * @param store where warnings and kicks are counted
   * @param offender who did it
   */
  public async count(
    store: CounterStore,
    offender: Offender,
  ): Promise<Penalty> {
    const warnings = offender.counter(`${this.rule}:warnings`)
    const warned = await store.hit(warnings, this.banWithin)
    if (warned <= this.warnings) return Penalty.warn(this.warningMessage)

    await store.clear(warnings)

    const kicks = offender.counter(`${this.rule}:kicks`)
    const kicked = await store.hit(kicks, this.banWithin)
    if (this.banAfter === null || kicked <= this.banAfter) {
      return Penalty.kick(this.kickMessage)
    }

    await store.clear(kicks)
    return Penalty.ban(this.banMessage, this.banFor)
  }

  /**
   * Drops the warnings of a user who left
   * @param user id of who left
   */
  public forget(user: number): void {
    this.warned.delete(user)
  }
}
