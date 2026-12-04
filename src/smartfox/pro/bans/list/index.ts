import { ConsoleLogger, type Logger } from '@netifyjs/netify'

import type { BanStore } from '../store/index.ts'

/**
 * Whether a login is banned, or that the store couldn't say
 */
export type BanAnswer = boolean | 'unreachable'

/**
 * Names and addresses that can't log in
 * @class
 */
export class Bans {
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
   * @param store where bans are kept
   * @param logger hears about a store that fails
   * @param strict whether a lookup that fails keeps the login out
   */
  public constructor(
    store: BanStore,
    logger: Logger = new ConsoleLogger(),
    strict = false,
  ) {
    this.store = store
    this.logger = logger
    this.strict = strict
  }

  /**
   * Bans a name and the address it came from
   * @param name who to keep out
   * @param address where they connected from, or empty
   * @param duration how long it lasts in ms, null for good
   * @param now clock time in ms
   */
  public add(
    name: string,
    address = '',
    duration: number | null = null,
    now: number = Date.now(),
  ): Promise<void> {
    return this.store
      .save({
        name,
        address,
        until: duration === null ? null : now + duration,
      })
      .catch((err: unknown): void => {
        this.logger.warn({ err }, 'Ban store failed')
      })
  }

  /**
   * Lets a name back in
   * @param name who to forgive
   */
  public lift(name: string): Promise<void> {
    return this.store.remove(name)
  }

  /**
   * Whether a login should be turned away
   * @param name who's asking
   * @param address where they connected from
   * @param now clock time in ms
   */
  public async has(
    name: string,
    address: string,
    now: number = Date.now(),
  ): Promise<BanAnswer> {
    try {
      const record = await this.store.find(name, address)
      if (record === null) return false
      if (record.until === null || record.until > now) return true

      await this.store.remove(record.name)
    } catch (err) {
      this.logger.warn({ err }, 'Ban store failed')
      if (this.strict) return 'unreachable'
    }

    return false
  }
}
