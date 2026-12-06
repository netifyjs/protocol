import {
  InboundHandlerAdapter,
  type Channel,
  type HandlerContext,
} from '@netifyjs/netify'

import { Tunnel } from '../../scale/tunnel/index.ts'
import { Closed, Opened } from '../event/index.ts'
import { Routes, type Keyed, type Route } from '../route/index.ts'
import { Session } from '../session/index.ts'

/**
 * A handler method tied to its instance
 */
type Bound = (session: Session, packet: unknown) => void | Promise<void>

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
   * Registers every decorated method of a handler, up its prototype chain
   * @param handler an instance with decorated methods
   */
  public add<T extends object>(handler: T): this {
    let prototype: unknown = Object.getPrototypeOf(handler)

    while (typeof prototype === 'object' && prototype !== null) {
      for (const name of Object.getOwnPropertyNames(prototype)) {
        const method: unknown = Object.getOwnPropertyDescriptor(
          prototype,
          name,
        )?.value
        const route = Routes.shared.find(method)
        if (route !== null) this.register(handler, route)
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
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (typeof message !== 'object' || message === null) {
      return context.fireChannelRead(message)
    }

    const type: unknown = message.constructor
    if (type !== this.lastType) {
      this.lastType = type
      this.lastKeys = this.keyed.get(type) ?? null
      this.lastTyped = this.typed.get(type) ?? null
    }

    const bound = this.lastKeys?.get((message as Keyed).route) ?? this.lastTyped
    if (bound === null) return context.fireChannelRead(message)

    const session = this.session(context.channel)
    session.reading = true
    return bound(session, message)
  }

  /**
   * Sends everything the read's handlers wrote in one flush
   * @param context the connection
   */
  public override channelReadComplete(context: HandlerContext): Promise<void> {
    const session = this.session(context.channel)
    if (session.reading) {
      session.reading = false
      void context.channel.flush()
    }

    return context.fireChannelReadComplete()
  }

  /**
   * Tells listeners a connection came up, once across shards
   * @param context the connection
   */
  public override async channelActive(context: HandlerContext): Promise<void> {
    if (!Tunnel.carries(context.channel)) {
      await this.emit(context, Opened.now())
    }

    await context.fireChannelActive()
  }

  /**
   * Tells listeners a connection went away
   * @param context the connection
   */
  public override async channelInactive(
    context: HandlerContext,
  ): Promise<void> {
    if (this.lastSession?.channel === context.channel) this.lastSession = null

    await this.emit(context, Closed.now())
    await context.fireChannelInactive()
  }

  /**
   * Hands a pipeline event to its listeners, then passes it on
   * @param context the connection
   * @param event whatever an earlier handler raised
   */
  public override async userEventTriggered(
    context: HandlerContext,
    event: unknown,
  ): Promise<void> {
    await this.emit(context, event)
    await context.fireUserEventTriggered(event)
  }

  /**
   * Runs every listener of an event in the order they were added
   * @param context the connection
   * @param event what happened
   */
  private async emit(context: HandlerContext, event: unknown): Promise<void> {
    if (typeof event !== 'object' || event === null) return

    const listeners = this.events.get(event.constructor)
    if (listeners === undefined) return

    const session = Session.of<U>(context.channel)
    for (const listener of listeners) {
      await listener(session, event)
    }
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
   * @param route what the method answers to
   */
  private register(handler: object, route: Route): void {
    const bound: Bound = route.method.bind(handler)
    this.lastType = null

    if (route.event) {
      const listeners = this.events.get(route.type) ?? []
      listeners.push(bound)
      this.events.set(route.type, listeners)
      return
    }

    if (route.key === null) {
      if (this.typed.has(route.type))
        throw new Error('Packet is already handled')
      this.typed.set(route.type, bound)
      return
    }

    const keys = this.keyed.get(route.type) ?? new Map<string | number, Bound>()
    if (keys.has(route.key)) throw new Error('Packet is already handled')
    keys.set(route.key, bound)
    this.keyed.set(route.type, keys)
  }
}
