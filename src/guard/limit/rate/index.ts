import type { Session } from '../../../session/client/session/index.ts'
import { Clock } from '../../clock/index.ts'
import { MemoryLimitStore } from '../../memory/index.ts'
import type { Guard } from '../../table/guard/index.ts'
import type { GuardPlan } from '../../table/guards/index.ts'
import type { Verdict } from '../../table/verdict/index.ts'
import type { LimitOptions } from '../options/index.ts'
import type { LimitStore } from '../store/index.ts'
import type { LimitWindow } from '../window/index.ts'

/**
 * Turns a packet into what's counted
 */
type Keyer = (session: Session, packet: unknown) => string

/**
 * Computes units consumed by one packet
 */
type Weigher = (packet: unknown, session: Session) => number

/**
 * Lets a set number of packets through in each window
 * @class
 */
export class RateLimit {
  /**
   * Why a packet over the limit is turned away
   */
  private static readonly reason: string = 'Rate is limited'

  /**
   * Window lengths by name, in ms
   */
  private static readonly windows: Readonly<
    Record<'second' | 'minute' | 'hour', number>
  > = { second: 1000, minute: 60_000, hour: 3_600_000 }

  /**
   * A reason for a store's late answer, or null
   * @param allowed what the store said
   */
  private static readonly reasonFor = (allowed: boolean): string | null =>
    allowed ? null : RateLimit.reason

  /**
   * The check the dispatcher runs
   */
  public readonly check: Guard

  /**
   * Most packets in a window
   */
  private readonly count: number

  /**
   * How long a window lasts, in ms
   */
  private readonly window: number

  /**
   * Gap each packet uses up, in ms
   */
  private readonly interval: number

  /**
   * How far ahead a session's meter can run before packets are turned away
   */
  private readonly tolerance: number

  /**
   * Which of a session's meters this limit uses
   */
  private readonly slot: number

  /**
   * Whoever numbered the slot
   */
  private readonly owner: object

  /**
   * Turns a packet into what's counted, or null for the session
   */
  private readonly key: Keyer | null

  /**
   * Computes packet weight, or null for unit cost
   */
  private readonly weight: Weigher | null

  /**
   * Where counts live for keys and UDP senders
   */
  private readonly store: LimitStore

  /**
   * Starts every key, naming the handler it guards
   */
  private readonly label: string

  /**
   * @param count most packets in a window
   * @param window how long a window lasts, in ms
   * @param options what's counted and where
   * @param label names the handler it guards
   * @param slot session meter index
   * @param owner whoever numbered the slot, or null
   */
  private constructor(
    count: number,
    window: number,
    options: LimitOptions<unknown>,
    label: string,
    slot: number,
    owner: object | null,
  ) {
    this.count = count
    this.window = window
    this.interval = window / count
    this.tolerance = window - this.interval + Clock.slack
    this.slot = slot
    this.owner = owner ?? this
    this.key = options.key ?? null
    this.weight = options.weight ?? null
    this.store = options.store ?? new MemoryLimitStore()
    this.label = label
    if (this.key === null && options.store === undefined) {
      this.check =
        this.weight === null
          ? (session: Session): Verdict => this.meter(session)
          : (session: Session, packet: unknown): Verdict =>
              this.weightedMeter(session, packet)
    } else {
      this.check = (session: Session, packet: unknown): Verdict =>
        this.counted(session, packet)
    }
  }

  /**
   * Builds a limit for each handler it's put on, checked up front
   * @param count most packets in a window
   * @param per how long a window lasts
   * @param options what's counted and where
   */
  public static plan<P, U>(
    count: number,
    per: LimitWindow,
    options: LimitOptions<P, U>,
  ): GuardPlan {
    const window = typeof per === 'number' ? per : RateLimit.windows[per]

    const reason = RateLimit.refusal(count, window, options)
    if (reason !== null) throw new Error(reason)

    return (label: string, slot?: number, owner?: object): Guard =>
      new RateLimit(
        count,
        window,
        options as LimitOptions<unknown>,
        label,
        slot ?? 0,
        owner ?? null,
      ).check
  }

  /**
   * Counts a packet on the session's own meter
   * @param session who sent it
   */
  private meter(session: Session): Verdict {
    const address = session.address
    if (address !== null) {
      return this.verdict(
        this.store.take(
          `${this.label}:${MemoryLimitStore.sourceKey(address.hostname)}`,
          this.count,
          this.window,
        ),
      )
    }

    const meters = session.internals.metersOf(this.owner)
    const slot = this.slot
    while (meters.length <= slot) meters.push(0)

    const now = Clock.now()
    const due = meters[slot] ?? 0
    const start = due > now ? due : now
    if (start - now > this.tolerance) return RateLimit.reason

    meters[slot] = start + this.interval
    return null
  }

  /**
   * Counts a weighted packet on the session's own meter
   * @param session who sent it
   * @param packet what they sent
   */
  private weightedMeter(session: Session, packet: unknown): Verdict {
    const cost = this.costOf(packet, session)
    if (cost === null) return RateLimit.reason

    const address = session.address
    if (address !== null) {
      return this.verdict(
        this.store.take(
          `${this.label}:${MemoryLimitStore.sourceKey(address.hostname)}`,
          this.count,
          this.window,
          cost,
        ),
      )
    }

    const meters = session.internals.metersOf(this.owner)
    const slot = this.slot
    while (meters.length <= slot) meters.push(0)

    const now = Clock.now()
    const due = meters[slot] ?? 0
    const start = due > now ? due : now
    const emission = this.interval * cost
    if (start - now > this.window - emission + Clock.slack) {
      return RateLimit.reason
    }

    meters[slot] = start + emission
    return null
  }

  /**
   * Counts a packet against its key in the store
   * @param session who sent it
   * @param packet what they sent
   */
  private counted(session: Session, packet: unknown): Verdict {
    const key = this.key === null ? null : this.key(session, packet)
    if (typeof key !== 'string') throw new Error('Limit key is invalid')

    if (this.weight === null) {
      return this.verdict(
        this.store.take(`${this.label}:${key}`, this.count, this.window),
      )
    }

    const cost = this.costOf(packet, session)
    if (cost === null) return RateLimit.reason

    return this.verdict(
      this.store.take(`${this.label}:${key}`, this.count, this.window, cost),
    )
  }

  /**
   * Computes and validates a packet's weight, or null
   * @param packet what they sent
   * @param session who sent it
   */
  private costOf(packet: unknown, session: Session): number | null {
    const weight = this.weight
    if (weight === null) return 1

    const cost = weight(packet, session)
    if (
      typeof cost !== 'number' ||
      !Number.isFinite(cost) ||
      cost <= 0 ||
      cost > this.count
    ) {
      return null
    }

    return cost
  }

  /**
   * Turns the store's answer into a reason, or null
   * @param allowed what the store said
   */
  private verdict(allowed: boolean | Promise<boolean>): Verdict {
    if (typeof allowed === 'boolean') {
      return allowed ? null : RateLimit.reason
    }

    return allowed.then(RateLimit.reasonFor)
  }

  /**
   * Why a limit can't work, or null
   * @param count most packets in a window
   * @param window how long a window lasts, in ms
   * @param options what's counted and where
   */
  private static refusal<P, U>(
    count: number,
    window: number | undefined,
    options: LimitOptions<P, U>,
  ): string | null {
    if (!Number.isInteger(count) || count < 1) return 'Limit count is invalid'
    if (window === undefined || !Number.isFinite(window) || window <= 0) {
      return 'Limit window is invalid'
    }

    if (options.store !== undefined && options.key === undefined) {
      return 'Limit with a store needs a key'
    }

    return null
  }
}
