import type { Session } from '../../dispatch/session/index.ts'
import {
  RateLimit,
  type LimitOptions,
  type LimitWindow,
} from '../limit/index.ts'

/**
 * Why a packet is turned away, or null to let it through
 */
export type Verdict = string | null | Promise<string | null>

/**
 * Looks at a packet before its handler runs
 */
export type GuardCheck<P, U = unknown> = (
  session: Session<U>,
  packet: P,
) => Verdict

/**
 * A guard as the dispatcher runs it
 */
export type Guard = (session: Session, packet: unknown) => Verdict

/**
 * Builds a guard for one handler
 */
export type GuardPlan = (label: string) => Guard

/**
 * Decorator that puts a guard in front of a handler
 */
export type GuardDecorator<P> = <
  T extends object,
  S extends Session,
  Q extends P,
>(
  method: (this: T, session: S, packet: Q) => void | Promise<void>,
  context: ClassMethodDecoratorContext<T>,
) => void

/**
 * Remembers which guards sit in front of which methods
 * @class
 */
export class Guards {
  /**
   * The table every guard decorator writes to
   */
  public static readonly shared: Guards = new Guards()

  /**
   * Guard plans by method, in the order they're written
   */
  private readonly table: Map<unknown, GuardPlan[]>

  /**
   * Starts with nothing guarded
   */
  private constructor() {
    this.table = new Map<unknown, GuardPlan[]>()
  }

  /**
   * A plan that hands back the same check every time
   * @param check what looks at each packet
   */
  public static fixed(check: Guard): GuardPlan {
    return (): Guard => check
  }

  /**
   * Every guard a method was decorated with
   * @param method any value found on a handler
   */
  public plans(method: unknown): readonly GuardPlan[] {
    return this.table.get(method) ?? []
  }

  /**
   * Builds a decorator that puts one guard in front of a method
   * @param plan builds the guard for each handler
   */
  public decorator<P>(plan: GuardPlan): GuardDecorator<P> {
    return <T extends object, S extends Session, Q extends P>(
      method: (this: T, session: S, packet: Q) => void | Promise<void>,
    ): void => {
      const plans = this.table.get(method) ?? []
      plans.unshift(plan)
      this.table.set(method, plans)
    }
  }
}

/**
 * Puts a check of your own in front of a handler
 * @param check why a packet is turned away, or null
 */
export const guard = <P, U = unknown>(
  check: GuardCheck<P, U>,
): GuardDecorator<P> => Guards.shared.decorator<P>(Guards.fixed(check as Guard))

/**
 * Lets a set number of packets through to a handler in each window
 * @param count most packets in a window
 * @param per how long a window lasts
 * @param options what's counted and where
 */
export const limit = <P = unknown, U = unknown>(
  count: number,
  per: LimitWindow,
  options: LimitOptions<P, U> = {},
): GuardDecorator<P> =>
  Guards.shared.decorator<P>(RateLimit.plan<P, U>(count, per, options))
