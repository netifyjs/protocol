import type { Handler } from '../../../guard/chain/index.ts'
import { Guards, type Guard } from '../../../guard/table/index.ts'
import { Routes, type Keyed, type Route } from '../../route/index.ts'
import { RouteGuards } from '../guards/index.ts'

/**
 * Bound packet handler paired with its route name
 */
export type BoundRoute = {
  /**
   * Wrapped route handler
   */
  readonly handler: Handler
  /**
   * Route label for middleware context
   */
  readonly name: string
}

/**
 * One discovered route method awaiting registration
 */
export type DiscoveredRoute = {
  /**
   * Method name on the handler instance
   */
  readonly name: string

  /**
   * Route metadata attached to the method
   */
  readonly route: Route
}

/**
 * Registers decorated routes and resolves packets with an inline cache
 * @class
 */
export class RouteTable {
  /**
   * Route name of the last matched handler
   */
  public lastRouteName: string

  /**
   * Handlers and names by packet class
   */
  private readonly typed: Map<unknown, BoundRoute>

  /**
   * Handlers and names by packet class, then key
   */
  private readonly keyed: Map<unknown, Map<string | number, BoundRoute>>

  /**
   * Listeners by event class
   */
  private readonly events: Map<unknown, Handler[]>

  /**
   * Guard builder allocating labels and session meter slots
   */
  private readonly guards: RouteGuards

  /**
   * Whether any keyed routes have been registered
   */
  private hasKeyed: boolean

  /**
   * Class of the last packet read, or null
   */
  private lastType: unknown

  /**
   * Keyed routes of the last packet's class, or null
   */
  private lastKeys: Map<string | number, BoundRoute> | null

  /**
   * The handler of the last packet's class, or null
   */
  private lastTyped: Handler | null

  /**
   * Route name of the last packet class's unkeyed handler
   */
  private lastTypedName: string

  /**
   * Starts with no registered routes or listeners
   */
  public constructor() {
    this.hasKeyed = false
    this.lastType = null
    this.lastKeys = null
    this.lastTyped = null
    this.lastRouteName = ''
    this.lastTypedName = ''

    this.events = new Map<unknown, Handler[]>()
    this.typed = new Map<unknown, BoundRoute>()
    this.keyed = new Map<unknown, Map<string | number, BoundRoute>>()
    this.guards = new RouteGuards()
  }

  /**
   * Registers every decorated method of a handler, calling its most derived version
   * @param handler an instance with decorated methods
   */
  public add<T extends object>(handler: T): void {
    const seen = new Set<string>()
    const prototypes: object[] = []
    const discovered: DiscoveredRoute[] = []
    let packetRoutes = 0
    let prototype: unknown = Object.getPrototypeOf(handler)

    while (typeof prototype === 'object' && prototype !== null) {
      prototypes.push(prototype)
      for (const name of Object.getOwnPropertyNames(prototype)) {
        if (seen.has(name)) continue

        const method: unknown = Object.getOwnPropertyDescriptor(
          prototype,
          name,
        )?.value
        const route = Routes.shared.find(method)
        if (route === null) {
          if (Guards.shared.plans(method).length > 0) {
            throw new Error('Guard needs a route')
          }

          continue
        }

        if (route.event && Guards.shared.plans(route.method).length > 0) {
          throw new Error('Event cannot be guarded')
        }

        seen.add(name)
        discovered.push({ name, route })
        if (!route.event) packetRoutes += 1
      }

      prototype = Object.getPrototypeOf(prototype)
    }

    const classGuards = this.guards.buildClassGuards(
      prototypes,
      handler,
      packetRoutes,
    )

    for (const entry of discovered) {
      this.register(
        handler,
        entry.name,
        entry.route,
        entry.route.event ? [] : classGuards,
      )
    }
  }

  /**
   * The bound handler for a packet, or null
   * @param message decoded packet to match
   */
  public find(message: object): Handler | null {
    const type: unknown = message.constructor
    if (!this.hasKeyed) {
      if (type !== this.lastType) {
        this.lastType = type
        const entry = this.typed.get(type) ?? null
        this.lastTyped = entry === null ? null : entry.handler
        this.lastRouteName = entry === null ? '' : entry.name
      }

      return this.lastTyped
    }

    if (type !== this.lastType) {
      this.lastType = type
      this.lastKeys = this.keyed.get(type) ?? null
      const entry = this.typed.get(type) ?? null
      this.lastTyped = entry === null ? null : entry.handler
      this.lastTypedName = entry === null ? '' : entry.name
    }

    if (this.lastKeys !== null) {
      const keyed = this.lastKeys.get((message as Keyed).route)
      if (keyed !== undefined) {
        this.lastRouteName = keyed.name
        return keyed.handler
      }
    }

    this.lastRouteName = this.lastTypedName
    return this.lastTyped
  }

  /**
   * Registered listeners for an event class, or undefined
   * @param type event constructor
   */
  public listeners(type: unknown): readonly Handler[] | undefined {
    return this.events.get(type)
  }

  /**
   * Whether any event listener is registered for a constructor
   * @param type event constructor
   */
  public hasEvent(type: unknown): boolean {
    return this.events.has(type)
  }

  /**
   * Whether any packet route is registered for a constructor
   * @param type packet constructor
   */
  public hasPacket(type: unknown): boolean {
    return this.typed.has(type) || this.keyed.has(type)
  }

  /**
   * Files one method under its packet class, key or event class
   * @param handler the instance it runs on
   * @param name method name looked up on the instance
   * @param route what the method answers to
   * @param classGuards class-level guards prepended for packet routes
   */
  private register(
    handler: object,
    name: string,
    route: Route,
    classGuards: readonly Guard[],
  ): void {
    const base = `${handler.constructor.name}.${name}`
    const bound = this.guards.wrap(handler, name, route, base, classGuards)

    this.invalidateCache()

    if (route.event) {
      const listeners = this.events.get(route.type) ?? []
      listeners.push(bound)
      this.events.set(route.type, listeners)
      return
    }

    if (route.key === null) {
      if (this.typed.has(route.type)) {
        throw new Error('Packet is already handled')
      }

      this.typed.set(route.type, {
        /**
         * Wrapped route handler
         */
        handler: bound,
        /**
         * Route label for middleware context
         */
        name: base,
      })
      return
    }

    const keys =
      this.keyed.get(route.type) ?? new Map<string | number, BoundRoute>()
    if (keys.has(route.key)) throw new Error('Packet is already handled')

    keys.set(route.key, {
      /**
       * Wrapped route handler
       */
      handler: bound,
      /**
       * Route label for middleware context
       */
      name: `${base}:${String(route.key)}`,
    })
    this.keyed.set(route.type, keys)
    this.hasKeyed = true
  }

  /**
   * Clears the single-entry packet lookup cache after route registration
   */
  private invalidateCache(): void {
    this.lastType = null
    this.lastKeys = null
    this.lastTyped = null
    this.lastRouteName = ''
    this.lastTypedName = ''
  }
}
