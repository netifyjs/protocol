import { Closed, Opened } from '../event/index.ts'
import type { Session } from '../session/index.ts'

/**
 * A packet class, the thing handlers register under
 */
export type PacketType<P> = {
  /**
   * Shape of its instances
   */
  readonly prototype: P
}

/**
 * A packet that picks its handler by key
 */
export type Keyed = {
  /**
   * Command name or opcode
   */
  readonly route: string | number
}

/**
 * A handler method the way the dispatcher calls it
 */
export type RouteMethod = (
  this: object,
  session: Session,
  packet: unknown,
) => void | Promise<void>

/**
 * What a decorated method answers to
 */
export type Route = {
  /**
   * Packet class it takes
   */
  readonly type: PacketType<unknown>

  /**
   * Key within that class, or null
   */
  readonly key: string | number | null

  /**
   * Whether it listens for an event
   */
  readonly event: boolean

  /**
   * The method itself
   */
  readonly method: RouteMethod
}

/**
 * Decorator for a method that takes one kind of packet
 */
export type RouteDecorator<P> = <T extends object, S extends Session>(
  method: (this: T, session: S, packet: P) => void | Promise<void>,
  context: ClassMethodDecoratorContext<T>,
) => void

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
      method: (this: T, session: S, packet: P) => void | Promise<void>,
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
    if (!event && (type === Opened || type === Closed)) {
      return 'Event is routed with on'
    }

    return null
  }
}

/**
 * Marks a method as the handler for a packet class
 * @param type packet class the method takes
 */
export const on = <P>(type: PacketType<P>): RouteDecorator<P> =>
  Routes.shared.decorator<P>(type, null)

/**
 * Marks a method as a listener for an event class
 * @param type event class the method takes
 */
export const when = <E>(type: PacketType<E>): RouteDecorator<E> =>
  Routes.shared.decorator<E>(type, null, true)

/**
 * Marks a method as the handler for one key of a packet class
 * @param type packet class the method takes
 * @param key command name or opcode
 */
export const keyed = <P extends Keyed>(
  type: PacketType<P>,
  key: string | number,
): RouteDecorator<P> => Routes.shared.decorator<P>(type, key)
