import type { BanModeId } from '../ban/record/index.ts'
import { BanMode } from '../packet/moderation/ban/request/index.ts'

/**
 * How request flooding is dealt with
 */
export type FloodFilterConfig = {
  /**
   * Most requests of each kind a user may send per second, by request name
   */
  readonly limits: Readonly<Record<string, number>>

  /**
   * How long a ban lasts in minutes, 60 by default
   */
  readonly banMinutes?: number

  /**
   * Seconds between the notice and the ban, 5 by default
   */
  readonly delaySeconds?: number

  /**
   * What a banned user is told
   */
  readonly banMessage?: string

  /**
   * Dropped requests before a ban, 5 by default
   */
  readonly maxFloodingAttempts?: number

  /**
   * Whether the ban is on the name or the address, the name by default
   */
  readonly banMode?: BanModeId

  /**
   * Whether dropped requests are logged, false by default
   */
  readonly logFloodingAttempts?: boolean

  /**
   * Most extension requests with no handler a user may send per second, any number by default
   */
  readonly maxUnknownReqRate?: number

  /**
   * Whether requests are also counted in the zone's counter store, false by default
   */
  readonly shared?: boolean
}

/**
 * How many requests of one kind a user sent in one second
 */
export type FloodCounter = {
  /**
   * The second being counted
   */
  second: number

  /**
   * Requests seen in it
   */
  count: number
}

/**
 * Counts each user's requests per second
 * @class
 */
export class FloodFilter {
  /**
   * What extension requests with no handler are counted as
   */
  public static readonly unknown: string = 'UnknownExtension'

  /**
   * How long a ban lasts in minutes
   */
  public readonly banMinutes: number

  /**
   * Seconds between the notice and the ban
   */
  public readonly delaySeconds: number

  /**
   * What a banned user is told
   */
  public readonly banMessage: string

  /**
   * Dropped requests before a ban
   */
  public readonly maxFloodingAttempts: number

  /**
   * Whether the ban is on the name or the address
   */
  public readonly banMode: BanModeId

  /**
   * Whether dropped requests are logged
   */
  public readonly logFloodingAttempts: boolean

  /**
   * Most requests of each kind per second
   */
  private readonly limits: Map<string, number>

  /**
   * @param config how request flooding is dealt with
   */
  public constructor(config: FloodFilterConfig) {
    this.banMinutes = config.banMinutes ?? 60
    this.delaySeconds = config.delaySeconds ?? 5
    this.banMessage = config.banMessage ?? 'Too much flooding, you are banned'
    this.maxFloodingAttempts = config.maxFloodingAttempts ?? 5
    this.banMode = config.banMode ?? BanMode.BY_NAME
    this.logFloodingAttempts = config.logFloodingAttempts ?? false
    this.limits = new Map<string, number>(Object.entries<number>(config.limits))
    if (config.maxUnknownReqRate !== undefined) {
      this.limits.set(FloodFilter.unknown, config.maxUnknownReqRate)
    }
  }

  /**
   * Most requests of a kind per second, or null
   * @param request name of the request
   */
  public limit(request: string): number | null {
    return this.limits.get(request) ?? null
  }

  /**
   * Whether one more request of a kind is too many for this second
   * @param counters the user's own counts
   * @param request name of the request
   * @param now clock time in ms
   */
  public floods(
    counters: Map<string, FloodCounter>,
    request: string,
    now: number = Date.now(),
  ): boolean {
    const limit = this.limits.get(request)
    if (limit === undefined) return false

    const second = Math.floor(now / 1000)
    const counter = counters.get(request)
    if (counter?.second !== second) {
      counters.set(request, { second, count: 1 })
      return limit < 1
    }

    counter.count += 1
    return counter.count > limit
  }
}
