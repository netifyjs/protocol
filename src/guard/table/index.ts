import type { Session } from '../../dispatch/session/index.ts'
import {
  RateLimit,
  type LimitOptions,
  type LimitWindow,
} from '../limit/index.ts'
import { Requirement, type RequiresOptions } from '../requires/index.ts'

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
export type GuardPlan = (label: string, slot?: number) => Guard

/**
 * Constructor of any handler class
 */
export type GuardTarget = abstract new (...args: never[]) => object

/**
 * Decorator that puts a guard in front of a handler method or class
 */
export type GuardDecorator<P = unknown> = {
  /**
   * Puts a guard in front of a handler method
   * @param method decorated handler method
   * @param context method decorator metadata
   */
  <T extends object, S extends Session, Q extends P>(
    method: (this: T, session: S, packet: Q) => unknown,
    context: ClassMethodDecoratorContext<T>,
  ): void

  /**
   * Puts a guard in front of every packet route on a handler class
   * @param target decorated handler class
   * @param context class decorator metadata
   */
  <T extends GuardTarget>(target: T, context: ClassDecoratorContext<T>): void
}

/**
 * Remembers which guards sit in front of which methods and classes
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
   * Guard plans by handler class, in the order they're written
   */
  private readonly classes: Map<unknown, GuardPlan[]>

  /**
   * Starts with nothing guarded
   */
  private constructor() {
    this.table = new Map<unknown, GuardPlan[]>()
    this.classes = new Map<unknown, GuardPlan[]>()
  }

  /**
   * A plan that hands back the same check every time
   * @param check what looks at each packet
   */
  public static fixed(check: Guard): GuardPlan {
    return (): Guard => check
  }

  /**
   * Creates guard and limit decorators bound to one session user type
   */
  public static for<U = unknown>(): GuardScope<U> {
    return new GuardScope<U>(Guards.shared)
  }

  /**
   * Puts a check of your own in front of a handler or class
   * @param check why a packet is turned away, or null
   */
  public static guard<P = unknown, U = unknown>(
    check: GuardCheck<P, U>,
  ): GuardDecorator<P> {
    return Guards.shared.decorator<P>(Guards.fixed(check as Guard))
  }

  /**
   * Lets a set number of packets through to a handler or class in each window
   * @param count most packets in a window
   * @param per how long a window lasts
   * @param options what's counted and where
   */
  public static limit<P = unknown, U = unknown>(
    count: number,
    per: LimitWindow,
    options: LimitOptions<P, U> = {},
  ): GuardDecorator<P> {
    return Guards.shared.decorator<P>(RateLimit.plan<P, U>(count, per, options))
  }

  /**
   * Turns packets away unless the handshake agreed on the given version and features
   * @param options minimum version and required features
   */
  public static requires(options: RequiresOptions): GuardDecorator {
    return Guards.shared.decorator<unknown>(
      Guards.fixed(Requirement.check(options)),
    )
  }

  /**
   * Every guard a method was decorated with
   * @param method any value found on a handler
   */
  public plans(method: unknown): readonly GuardPlan[] {
    return this.table.get(method) ?? []
  }

  /**
   * Every guard a handler class was decorated with
   * @param target handler class constructor
   */
  public classPlans(target: unknown): readonly GuardPlan[] {
    return this.classes.get(target) ?? []
  }

  /**
   * Builds a decorator that puts one guard in front of a method or class
   * @param plan builds the guard for each handler
   */
  public decorator<P = unknown>(plan: GuardPlan): GuardDecorator<P> {
    const apply = (
      target: unknown,
      context: ClassMethodDecoratorContext | ClassDecoratorContext,
    ): void => {
      const store = context.kind === 'class' ? this.classes : this.table
      const plans = store.get(target) ?? []
      plans.unshift(plan)
      store.set(target, plans)
    }

    return apply as GuardDecorator<P>
  }
}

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
  ): GuardDecorator<P> => this.table.decorator<P>(Guards.fixed(check as Guard))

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
  public readonly requires = (options: RequiresOptions): GuardDecorator =>
    this.table.decorator<unknown>(Guards.fixed(Requirement.check(options)))
}
