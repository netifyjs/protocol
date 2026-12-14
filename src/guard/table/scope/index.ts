import type { LimitOptions } from '../../limit/options/index.ts'
import { RateLimit } from '../../limit/rate/index.ts'
import type { LimitWindow } from '../../limit/window/index.ts'
import type { RequiresOptions } from '../../requires/options/index.ts'
import { Requirement } from '../../requires/requirement/index.ts'
import type { GuardCheck } from '../check/index.ts'
import type { GuardDecorator } from '../decorator/index.ts'
import type { Guard } from '../guard/index.ts'
import type { Guards } from '../guards/index.ts'

/**
 * Guard and rate limit decorators scoped to one session user type
 * @class
 */
export class GuardScope<U = unknown> {
  /**
   * Table that stores each guard plan
   */
  private readonly table: Guards

  /**
   * @param table shared guard table
   */
  public constructor(table: Guards) {
    this.table = table
  }

  /**
   * Puts a check of your own in front of a handler or class
   * @param check why a packet is turned away, or null
   */
  public readonly guard = <P = unknown>(
    check: GuardCheck<P, U>,
  ): GuardDecorator<P> => this.table.decorator<P>((): Guard => check as Guard)

  /**
   * Lets a set number of packets through to a handler or class in each window
   * @param count most packets in a window
   * @param per how long a window lasts
   * @param options what's counted and where
   */
  public readonly limit = <P = unknown>(
    count: number,
    per: LimitWindow,
    options: LimitOptions<P, U> = {},
  ): GuardDecorator<P> =>
    this.table.decorator<P>(RateLimit.plan<P, U>(count, per, options))

  /**
   * Turns packets away unless the handshake agreed on the given version and features
   * @param options minimum version and required features
   */
  public readonly requires = (options: RequiresOptions): GuardDecorator => {
    const check = Requirement.check(options)

    return this.table.decorator<unknown>((): Guard => check)
  }
}
