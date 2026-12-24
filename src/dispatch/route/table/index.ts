import { Closed } from '../../../session/event/closed/index.ts'
import { Invalid } from '../../../session/event/invalid/index.ts'
import { Opened } from '../../../session/event/opened/index.ts'
import type { Session } from '../../../session/client/session/index.ts'
import type { RouteDecorator } from '../decorator/index.ts'
import type { Route } from '../entry/index.ts'
import type { RouteMethod } from '../method/index.ts'
import type { PacketType } from '../../../packet/type/index.ts'

/**
 * Remembers which methods handle which packets
 * @class
 */
export class Routes {
  /**
   * The table every decorator writes to
   */
  public static readonly shared: Routes = new Routes()

  /**
   * Every decorated method
   */
  private readonly table: Map<unknown, Route>

  /**
   * Starts with nothing decorated
   */
  private constructor() {
    this.table = new Map<unknown, Route>()
  }

  /**
   * The route a method was decorated with, or null
   * @param method any value found on a handler
   */
  public find(method: unknown): Route | null {
    return this.table.get(method) ?? null
  }

  /**
   * Builds the decorator behind on and keyed
   * @param type packet class the method takes
   * @param key key within that class, or null
   * @param event whether it listens for an event
   */
  public decorator<P>(
    type: PacketType<P>,
    key: string | number | null,
    event = false,
  ): RouteDecorator<P> {
    const reason = Routes.refusal(type, event)
    if (reason !== null) throw new Error(reason)

    return <T extends object, S extends Session>(
      method: (this: T, session: S, packet: P) => unknown,
    ): void => {
      this.table.set(method, {
        type,
        key,
        event,
        method: method as RouteMethod,
      })
    }
  }

  /**
   * Why a method can't take this class, or null
   * @param type class the method takes
   * @param event whether it listens for an event
   */
  private static refusal(type: unknown, event: boolean): string | null {
    if (!event && (type === Opened || type === Closed || type === Invalid)) {
      return 'Event is routed with on'
    }

    return null
  }
}
