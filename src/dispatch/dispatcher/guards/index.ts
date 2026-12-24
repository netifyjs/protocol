import { GuardChain, type Handler } from '../../../guard/chain/index.ts'
import {
  Guards,
  type Guard,
  type GuardPlan,
} from '../../../guard/table/index.ts'
import type { Route } from '../../route/index.ts'
import type { Session } from '../../../session/client/session/index.ts'

/**
 * One class-level guard plan paired with its owner label
 */
export type ClassGuardPlan = {
  /**
   * Class name used as the base rate limit label
   */
  readonly label: string

  /**
   * Factory building the guard instance
   */
  readonly plan: GuardPlan
}

/**
 * Instantiates class and method guards with unique labels and meter slots
 * @class
 */
export class RouteGuards {
  /**
   * How many rate limits have been registered under each handler label
   */
  private readonly labels: Map<string, number>

  /**
   * Session meter slots handed out by this dispatcher
   */
  private slots: number

  /**
   * Starts with no allocated guard slots
   */
  public constructor() {
    this.labels = new Map<string, number>()
    this.slots = 0
  }

  /**
   * Collects and instantiates class-level guards from base to concrete class
   * @param prototypes prototype chain from derived to base
   * @param handler instance being registered
   * @param packetRoutes number of non-event routes on the handler
   */
  public buildClassGuards(
    prototypes: readonly object[],
    handler: object,
    packetRoutes: number,
  ): Guard[] {
    const classPlans = RouteGuards.collectClassPlans(prototypes, handler)
    if (classPlans.length > 0 && packetRoutes === 0) {
      throw new Error('Guard needs a route')
    }

    const guards: Guard[] = []
    for (const entry of classPlans) {
      guards.push(this.build(entry.plan, entry.label))
    }

    return guards
  }

  /**
   * Binds a route method to its handler instance and wraps it in its guards
   * @param handler the instance the method runs on
   * @param name method name looked up on the instance
   * @param route metadata describing the route
   * @param base owner label for method rate limits
   * @param classGuards class-level guards prepended for packet routes
   */
  public wrap(
    handler: object,
    name: string,
    route: Route,
    base: string,
    classGuards: readonly Guard[],
  ): Handler {
    const method: unknown = Reflect.get(handler, name)
    const target: Route['method'] =
      typeof method === 'function' ? (method as Route['method']) : route.method

    const plans = Guards.shared.plans(route.method)
    if (route.event && plans.length > 0) {
      throw new Error('Event cannot be guarded')
    }

    const methodGuards = plans.map((plan: GuardPlan): Guard =>
      this.build(plan, base),
    )
    const guards =
      classGuards.length === 0
        ? methodGuards
        : [...classGuards, ...methodGuards]
    if (guards.length === 0) {
      return (session: Session, packet: unknown): unknown =>
        target.call(handler, session, packet)
    }

    return GuardChain.wrapBound(handler, target, guards)
  }

  /**
   * Collects class-level guard plans from base classes down to the concrete class
   * @param prototypes prototype chain from derived to base
   * @param handler instance being registered
   */
  private static collectClassPlans(
    prototypes: readonly object[],
    handler: object,
  ): ClassGuardPlan[] {
    const collected: ClassGuardPlan[] = []
    for (let index = prototypes.length - 1; index >= 0; index--) {
      const current = prototypes[index]
      if (current === undefined) continue

      const descriptor = Object.getOwnPropertyDescriptor(current, 'constructor')
      const target: unknown = descriptor?.value
      if (typeof target !== 'function') continue

      const plans = Guards.shared.classPlans(target)
      if (plans.length === 0) continue

      const label =
        target.name.length > 0 ? target.name : handler.constructor.name
      for (const plan of plans) {
        collected.push({ label, plan })
      }
    }

    return collected
  }

  /**
   * Instantiates one guard plan with a unique label and session meter slot
   * @param plan factory building the guard
   * @param base owner name for rate limit keys
   */
  private build(plan: GuardPlan, base: string): Guard {
    if (plan.length === 0) return plan(base)

    const seen = this.labels.get(base) ?? 0
    this.labels.set(base, seen + 1)
    return plan(
      seen === 0 ? base : `${base}#${String(seen)}`,
      this.slots++,
      this,
    )
  }
}
