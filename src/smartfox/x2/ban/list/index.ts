import { ConsoleLogger, type Logger } from '@netifyjs/netify'

import { BanMode } from '../../packet/moderation/ban/request/index.ts'
import type { BanModeId, BanRecord } from '../record/index.ts'
import type { BanStore } from '../store/index.ts'

/**
 * A running ban, null for none, or that the store couldn't say
 */
export type BanAnswer = BanRecord | 'unreachable' | null

/**
 * Names and addresses that can't log into a zone
 * @class
 */
export class Bans {
  /**
   * Zone the bans apply to
   */
  private readonly zone: string

  /**
   * Where bans are kept
   */
  private readonly store: BanStore

  /**
   * Hears about a store that fails
   */
  private readonly logger: Logger

  /**
   * Whether a lookup that fails keeps the login out
   */
  private readonly strict: boolean

  /**
   * @param zone zone the bans apply to
   * @param store where bans are kept
   * @param logger hears about a store that fails
   */
  public constructor(
    zone: string,
    store: BanStore,
    logger: Logger = new ConsoleLogger(),
    strict = false,
  ) {
    this.zone = zone
    this.store = store
    this.logger = logger
    this.strict = strict
  }

  /**
   * Bans a name or an address
   * @param mode what the ban is tied to
   * @param value the name or address
   * @param duration how long it lasts in ms
   * @param reason why it was handed out
   * @param now clock time in ms
   */
  public add(
    mode: BanModeId,
    value: string,
    duration: number,
    reason = '',
    now: number = Date.now(),
  ): Promise<void> {
    return this.store
      .save({
        zone: this.zone,
        mode,
        value,
        until: now + duration,
        reason,
      })
      .catch((err: unknown): void => {
        this.logger.warn({ err }, 'Ban store failed')
      })
  }

  /**
   * Lets a name or address back in
   * @param mode what the ban is tied to
   * @param value the name or address
   */
  public lift(mode: BanModeId, value: string): Promise<void> {
    return this.store.remove(this.zone, mode, value)
  }

  /**
   * The ban that's still running on a name, or null
   * @param name who's asking to log in
   * @param now clock time in ms
   */
  public named(name: string, now: number = Date.now()): Promise<BanAnswer> {
    return this.running(BanMode.BY_NAME, name, now)
  }

  /**
   * The ban that's still running on an address, or null
   * @param address where a login came from
   * @param now clock time in ms
   */
  public addressed(
    address: string,
    now: number = Date.now(),
  ): Promise<BanAnswer> {
    return this.running(BanMode.BY_ADDRESS, address, now)
  }

  /**
   * A ban that hasn't run out, or null
   * @param mode what the ban is tied to
   * @param value the name or address
   * @param now clock time in ms
   */
  private async running(
    mode: BanModeId,
    value: string,
    now: number,
  ): Promise<BanAnswer> {
    try {
      const record = await this.store.find(this.zone, mode, value)
      if (record === null) return null
      if (record.until > now) return record

      await this.store.remove(this.zone, mode, value)
    } catch (err) {
      this.logger.warn({ err }, 'Ban store failed')
      if (this.strict) return 'unreachable'
    }

    return null
  }
}
