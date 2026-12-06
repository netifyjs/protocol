import {
  InboundHandlerAdapter,
  type Channel,
  type HandlerContext,
  type Outcome,
} from '@netifyjs/netify'

import { Closed, Opened } from '../event/index.ts'
import { Routes, type Keyed, type Route } from '../route/index.ts'
import { Session } from '../session/index.ts'

/**
 * A handler method tied to its instance
 */
type Bound = (session: Session, packet: unknown) => Outcome

/**
 * Hands each packet to the method decorated for it
 * @class
 */
export class PacketDispatcher<U = unknown> extends InboundHandlerAdapter {
  /**
   * Handlers by packet class
   */
  private readonly typed: Map<unknown, Bound>

  /**
   * Handlers by packet class, then key
   */
  private readonly keyed: Map<unknown, Map<string | number, Bound>>

  /**
   * Listeners by event class
   */
  private readonly events: Map<unknown, Bound[]>

  /**
   * Class of the last packet read, or null
   */
  private lastType: unknown

  /**
   * Keyed handlers of the last packet's class, or null
   */
  private lastKeys: Map<string | number, Bound> | null

  /**
   * The handler of the last packet's class, or null
   */
  private lastTyped: Bound | null

  /**
   * Session of the last connection read, or null
   */
  private lastSession: Session<U> | null

  /**
   * Starts with no handlers
   */
  private constructor() {
    super()

    this.lastType = null
    this.lastKeys = null
    this.lastTyped = null
    this.lastSession = null

    this.events = new Map<unknown, Bound[]>()
    this.typed = new Map<unknown, Bound>()
    this.keyed = new Map<unknown, Map<string | number, Bound>>()
  }

  /**
   * An empty dispatcher, ready for handlers
   */
  public static of<U>(): PacketDispatcher<U> {
    return new PacketDispatcher<U>()
  }

  /**
   * Registers every decorated method of a handler, calling its most derived version
   * @param handler an instance with decorated methods
   */
  public add<T extends object>(handler: T): this {
    const seen = new Set<string>()
    let prototype: unknown = Object.getPrototypeOf(handler)

    while (typeof prototype === 'object' && prototype !== null) {
      for (const name of Object.getOwnPropertyNames(prototype)) {
        if (seen.has(name)) continue

        const method: unknown = Object.getOwnPropertyDescriptor(
          prototype,
          name,
        )?.value
        const route = Routes.shared.find(method)
        if (route === null) continue

        seen.add(name)
        this.register(handler, name, route)
      }

      prototype = Object.getPrototypeOf(prototype)
    }

    return this
  }

  /**
   * Calls the handler for a packet, or passes it on
   * @param context the connection
   * @param message a decoded packet
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (typeof message !== 'object' || message === null) {
      context.fireChannelRead(message)
      return
    }

    const type: unknown = message.constructor
    if (type !== this.lastType) {
      this.lastType = type
      this.lastKeys = this.keyed.get(type) ?? null
      this.lastTyped = this.typed.get(type) ?? null
    }

    const bound = this.lastKeys?.get((message as Keyed).route) ?? this.lastTyped
    if (bound === null) {
      context.fireChannelRead(message)
      return
    }

    const outcome = bound(this.session(context.channel), message)
    if (outcome instanceof Promise) PacketDispatcher.hold(context, outcome)
  }

  /**
   * Tells listeners a connection came up, once across shards
   * @param context the connection
   */
  public override channelActive(context: HandlerContext): void {
    if (!this.session(context.channel).moved) this.emit(context, Opened.now())

    context.fireChannelActive()
  }

  /**
   * Tells listeners a connection went away
   * @param context the connection
   */
  public override channelInactive(context: HandlerContext): void {
    this.emit(context, Closed.now())
    if (this.lastSession?.channel === context.channel) this.lastSession = null

    context.fireChannelInactive()
  }

  /**
   * Hands a pipeline event to its listeners, then passes it on
   * @param context the connection
   * @param event whatever an earlier handler raised
   */
  public override userEventTriggered(
    context: HandlerContext,
    event: unknown,
  ): void {
    this.emit(context, event)
    context.fireUserEventTriggered(event)
  }

  /**
   * Holds later reads back while an async handler runs
   * @param context the connection
   * @param outcome what the handler is still doing
   */
  private static hold(context: HandlerContext, outcome: Promise<void>): void {
    const channel = context.channel
    const paused = channel.isActive

    if (paused) channel.pauseReads()
    outcome.then(
      (): void => {
        if (paused) channel.resumeReads()
      },
      (error: unknown): void => {
        if (paused) channel.resumeReads()
        context.fireExceptionCaught(error)
      },
    )
  }

  /**
   * Runs every listener of an event in the order they were added
   * @param context the connection
   * @param event what happened
   */
  private emit(context: HandlerContext, event: unknown): void {
    if (typeof event !== 'object' || event === null) return

    const listeners = this.events.get(event.constructor)
    if (listeners === undefined) return

    const session = this.session(context.channel)
    const rest = PacketDispatcher.run(listeners, 0, session, event)
    if (rest !== null) PacketDispatcher.hold(context, rest)
  }

  /**
   * Calls listeners from one on, waiting for any that return a promise
   * @param listeners every listener of the event
   * @param from the first one to call
   * @param session the connection's session
   * @param event what happened
   */
  private static run(
    listeners: readonly Bound[],
    from: number,
    session: Session,
    event: unknown,
  ): Promise<void> | null {
    for (let index = from; index < listeners.length; index++) {
      const outcome = listeners[index]?.(session, event)
      if (!(outcome instanceof Promise)) continue

      return outcome.then(
        (): Promise<void> | undefined =>
          PacketDispatcher.run(listeners, index + 1, session, event) ??
          undefined,
      )
    }

    return null
  }

  /**
   * A connection's session, looked up once for a run of reads
   * @param channel the connection
   */
  private session(channel: Channel): Session<U> {
    const last = this.lastSession
    if (last !== null && last.channel === channel) return last

    const session = Session.of<U>(channel)
    this.lastSession = session
    return session
  }

  /**
   * Files one method under its packet class and key
   * @param handler the instance it runs on
   * @param name the method's name, looked up on the instance
   * @param route what the method answers to
   */
  private register(handler: object, name: string, route: Route): void {
    const method: unknown = Reflect.get(handler, name)
    const bound: Bound =
      typeof method === 'function'
        ? (method as Route['method']).bind(handler)
        : route.method.bind(handler)
    this.lastType = null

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

      this.typed.set(route.type, bound)
      return
    }

    const keys = this.keyed.get(route.type) ?? new Map<string | number, Bound>()
    if (keys.has(route.key)) throw new Error('Packet is already handled')
    keys.set(route.key, bound)
    this.keyed.set(route.type, keys)
  }
}
