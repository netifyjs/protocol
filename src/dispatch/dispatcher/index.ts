import {
  DatagramChannel,
  InboundHandlerAdapter,
  WebSocketChannel,
  WebSocketHandshakeComplete,
  type Channel,
  type HandlerContext,
  type Outcome,
} from '@netifyjs/netify'

import { PacketCodec } from '../../codec/index.ts'
import { Hello, Refused, Welcome } from '../../handshake/packets/index.ts'
import type { Handshake } from '../../handshake/terms/index.ts'
import { Arrival } from '../arrival/index.ts'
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

    if (message instanceof Arrival) {
      this.arrive(context, message)
      return
    }

    const session = this.session(context.channel)
    if (session.waiting) {
      this.greet(context, session, message)
      return
    }

    const bound = this.find(message)
    if (bound === null) {
      if (this.events.has(message.constructor)) {
        throw new Error('Packet is routed with when')
      }

      if (!this.repeated(context, session, message)) {
        context.fireChannelRead(message)
      }

      return
    }

    const outcome = bound(session, message)
    if (outcome instanceof Promise) PacketDispatcher.hold(context, outcome)
  }

  /**
   * Tells listeners a connection came up
   * @param context the connection
   */
  public override channelActive(context: HandlerContext): void {
    if (!PacketDispatcher.shared(context.channel)) {
      const session = this.session(context.channel)
      if (session.waiting) PacketDispatcher.begin(session, false)
      else this.emit(context, session, Opened.now())
    }

    context.fireChannelActive()
  }

  /**
   * Tells listeners a connection went away
   * @param context the connection
   */
  public override channelInactive(context: HandlerContext): void {
    if (!PacketDispatcher.shared(context.channel)) {
      const session = this.session(context.channel)
      if (!session.waiting) this.emit(context, session, Closed.now())
    }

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
    const session = this.session(context.channel)
    if (event instanceof WebSocketHandshakeComplete && session.waiting) {
      PacketDispatcher.begin(session, true)
    }

    this.emit(context, session, event)
    context.fireUserEventTriggered(event)
  }

  /**
   * Whether every UDP peer shares the channel, with sessions coming from its codec
   * @param channel any channel
   */
  private static shared(channel: Channel): boolean {
    return channel instanceof DatagramChannel
  }

  /**
   * Routes a packet or event from a UDP session
   * @param context the datagram channel
   * @param arrival the message and who sent it
   */
  private arrive(context: HandlerContext, arrival: Arrival): void {
    const session = arrival.session
    const message = arrival.message
    if (session.waiting) {
      if (message instanceof Opened) PacketDispatcher.begin(session, false)
      else if (!(message instanceof Closed)) {
        this.greet(context, session, message)
      }

      return
    }

    if (this.events.has(message.constructor)) {
      this.emit(context, session, message)
      return
    }

    const bound = this.find(message)
    if (bound === null) {
      if (!this.repeated(context, session, message)) {
        context.fireChannelRead(arrival)
      }

      return
    }

    const outcome = bound(session, message)
    if (outcome instanceof Promise) PacketDispatcher.hold(context, outcome)
  }

  /**
   * Opens the handshake, a client saying hello
   * @param session the new connection
   * @param upgraded whether a WebSocket upgrade just finished
   */
  private static begin(session: Session, upgraded: boolean): void {
    const handshake = session.handshake
    if (handshake?.role !== 'client') return
    if (!upgraded && PacketDispatcher.upgrading(session.channel)) return

    session.send(handshake.hello())
  }

  /**
   * Whether a WebSocket upgrade still has to finish before anything is sent
   * @param channel the connection
   */
  private static upgrading(channel: Channel): boolean {
    return (
      !(channel instanceof WebSocketChannel) &&
      PacketCodec.on(channel)?.framed() === true
    )
  }

  /**
   * Settles the handshake with a packet that came in before it finished
   * @param context the connection
   * @param session who sent it
   * @param message what they sent
   */
  private greet(
    context: HandlerContext,
    session: Session,
    message: object,
  ): void {
    const handshake = session.handshake
    if (handshake === null || session.refused) return

    if (handshake.role === 'server') {
      this.welcome(context, session, handshake, message)
      return
    }

    if (message instanceof Welcome) {
      const reason = handshake.mismatch(message)
      if (reason !== null) {
        PacketDispatcher.drop(context, session, new Error(reason))
        return
      }

      session.agree(message.version, message.features)
      this.emit(context, session, Opened.now())
      return
    }

    if (message instanceof Refused) {
      session.refuse()
      void session.close()

      if (this.events.has(Refused)) this.emit(context, session, message)
      else {
        context.fireExceptionCaught(
          new Error('Version is refused', { cause: message }),
        )
      }

      return
    }

    PacketDispatcher.drop(context, session, new Error('Welcome is missing'))
  }

  /**
   * Answers a client's hello with a welcome or a refusal
   * @param context the connection
   * @param session the client
   * @param handshake what the server speaks
   * @param message the client's first packet
   */
  private welcome(
    context: HandlerContext,
    session: Session,
    handshake: Handshake,
    message: object,
  ): void {
    const answer =
      message instanceof Hello
        ? handshake.answer(message)
        : handshake.refused('Hello is missing')

    if (answer instanceof Refused) {
      session.refuse()
      session.send(answer)
      void session.close()
      return
    }

    session.agree(answer.version, answer.features)
    session.send(answer)
    this.emit(context, session, Opened.now())
  }

  /**
   * Hangs up on a handshake packet sent after the handshake, true if it was one
   * @param context the connection
   * @param session who sent it
   * @param message a packet nothing handles
   */
  private repeated(
    context: HandlerContext,
    session: Session,
    message: object,
  ): boolean {
    if (session.handshake === null) return false
    if (
      !(message instanceof Hello) &&
      !(message instanceof Welcome) &&
      !(message instanceof Refused)
    ) {
      return false
    }

    PacketDispatcher.drop(context, session, new Error('Handshake is repeated'))
    return true
  }

  /**
   * Hangs up on a session that broke the handshake
   * @param context the connection
   * @param session who broke it
   * @param error what went wrong
   */
  private static drop(
    context: HandlerContext,
    session: Session,
    error: Error,
  ): void {
    session.refuse()
    void session.close()
    context.fireExceptionCaught(error)
  }

  /**
   * The method for a packet, or null
   * @param message a packet
   */
  private find(message: object): Bound | null {
    const type: unknown = message.constructor
    if (type !== this.lastType) {
      this.lastType = type
      this.lastKeys = this.keyed.get(type) ?? null
      this.lastTyped = this.typed.get(type) ?? null
    }

    return this.lastKeys?.get((message as Keyed).route) ?? this.lastTyped
  }

  /**
   * Holds later reads back while an async handler runs
   * @param context the connection
   * @param outcome what the handler is still doing
   */
  private static hold(context: HandlerContext, outcome: Promise<void>): void {
    const channel = context.channel
    const paused = channel.isActive && !PacketDispatcher.shared(channel)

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
   * @param session whose event it is
   * @param event what happened
   */
  private emit(
    context: HandlerContext,
    session: Session,
    event: unknown,
  ): void {
    if (typeof event !== 'object' || event === null) return

    const type: unknown = event.constructor
    const listeners = this.events.get(type)
    if (listeners === undefined) {
      if (this.typed.has(type) || this.keyed.has(type)) {
        throw new Error('Event is routed with on')
      }

      return
    }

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
