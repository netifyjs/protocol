import {
  ByteBuf,
  DatagramChannel,
  DecoderError,
  InboundHandlerAdapter,
  ReconnectingClient,
  WebSocketChannel,
  WebSocketHandshakeComplete,
  type Channel,
  type HandlerContext,
} from '@netifyjs/netify'

import { PacketCodec } from '../../codec/index.ts'
import { GuardChain, type Handler } from '../../guard/chain/index.ts'
import { Guards, type Guard, type GuardPlan } from '../../guard/table/index.ts'
import type { Landing } from '../../handoff/landing/index.ts'
import { Arrive, Move } from '../../handoff/packets/index.ts'
import { Handoff } from '../../handoff/terms/index.ts'
import { Hello, Refused, Welcome } from '../../handshake/packets/index.ts'
import type { Handshake } from '../../handshake/terms/index.ts'
import type { Protocol } from '../../protocol/index.ts'
import { RpcReply, RpcRequest } from '../../rpc/packets/index.ts'
import { Arrival } from '../arrival/index.ts'
import { Blocked, Closed, Invalid, Moved, Opened } from '../event/index.ts'
import type {
  MiddlewareContext,
  PacketMiddleware,
} from '../middleware/index.ts'
import { Routes, type Keyed, type Route } from '../route/index.ts'
import { Session, type HoldSlot } from '../session/index.ts'

/**
 * One discovered route method awaiting registration
 */
type DiscoveredRoute = {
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
 * One class-level guard plan paired with its owner label
 */
type ClassGuardPlan = {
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
 * A handler method tied to its instance, with its guards in front
 */
type Bound = Handler

/**
 * Runs a pre-composed middleware chain around a matched route handler
 */
type MiddlewareRunner = (
  bound: Bound,
  session: Session,
  message: object,
  route: string,
) => unknown

/**
 * Hands each packet to the method decorated for it
 * @class
 */
export class PacketDispatcher<U = unknown> extends InboundHandlerAdapter {
  /**
   * Empty payload reused for RPC error replies
   */
  private static readonly emptyBytes: Uint8Array = new Uint8Array(0)

  /**
   * Reusable byte buffer for synchronous RPC request decoding
   */
  private static readonly rpcBuffer: ByteBuf = ByteBuf.wrap(new Uint8Array(0))

  /**
   * Pattern matching permitted characters in a shard redirect hostname
   */
  private static readonly validMoveHost: RegExp = /^[A-Za-z0-9.:\-[\]]+$/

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
   * Route names keyed by bound handler for middleware context
   */
  private readonly routeNames: Map<Bound, string>

  /**
   * Registered middleware interceptors in execution order
   */
  private readonly middlewares: PacketMiddleware<never>[]

  /**
   * Pre-composed middleware runner rebuilt on use, or null
   */
  private middlewareChain: MiddlewareRunner | null

  /**
   * Whether any keyed routes have been registered
   */
  private hasKeyed: boolean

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
   * Route name of the last matched handler
   */
  private lastRouteName: string

  /**
   * Route name of the last packet class's unkeyed handler
   */
  private lastTypedName: string

  /**
   * Last matched keyed handler, or null
   */
  private lastKeyedBound: Bound | null

  /**
   * Route name of the last matched keyed handler
   */
  private lastKeyedName: string

  /**
   * Session of the last connection read, or null
   */
  private lastSession: Session<U> | null

  /**
   * How many rate limits have been registered under each handler label
   */
  private readonly labels: Map<string, number>

  /**
   * Session meter slots handed out by this dispatcher
   */
  private slots: number

  /**
   * Starts with no handlers
   */
  private constructor() {
    super()

    this.hasKeyed = false
    this.lastType = null
    this.lastKeys = null
    this.lastTyped = null
    this.lastRouteName = ''
    this.lastTypedName = ''
    this.lastKeyedBound = null
    this.lastKeyedName = ''
    this.lastSession = null

    this.events = new Map<unknown, Bound[]>()
    this.typed = new Map<unknown, Bound>()
    this.keyed = new Map<unknown, Map<string | number, Bound>>()
    this.routeNames = new Map<Bound, string>()
    this.middlewares = []
    this.middlewareChain = null
    this.labels = new Map<string, number>()
    this.slots = 0
  }

  /**
   * An empty dispatcher, ready for handlers
   */
  public static of<U>(): PacketDispatcher<U> {
    return new PacketDispatcher<U>()
  }

  /**
   * Registers a middleware interceptor around every matched packet route
   * @param middleware runs around each matched route handler
   */
  public use(middleware: PacketMiddleware<U>): this {
    this.middlewares.push(middleware)
    this.middlewareChain = PacketDispatcher.composeMiddleware(this.middlewares)
    return this
  }

  /**
   * Registers every decorated method of a handler, calling its most derived version
   * @param handler an instance with decorated methods
   */
  public add<T extends object>(handler: T): this {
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

    const classPlans = this.collectClassPlans(prototypes, handler)
    if (classPlans.length > 0 && packetRoutes === 0) {
      throw new Error('Guard needs a route')
    }

    const classGuards: Guard[] = []
    for (const entry of classPlans) {
      classGuards.push(this.buildGuard(entry.plan, entry.label))
    }

    for (const entry of discovered) {
      this.register(
        handler,
        entry.name,
        entry.route,
        entry.route.event ? [] : classGuards,
      )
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

    if (message.constructor === Arrival) {
      this.arrive(context, message)
      return
    }

    const session = this.session(context.channel)
    if (session.gated) {
      if (session.waiting) {
        this.greet(context, session, message)
        return
      }

      if (session.arriving) {
        PacketDispatcher.hangUp(
          context,
          session,
          new Error('Arrival is in progress'),
        )
        return
      }

      if (session.moving) return
    }

    if (message.constructor === Invalid) {
      this.emit(context, session, message)
      return
    }

    const bound = this.find(message)
    if (bound === null) {
      if (this.reserved(context, session, message)) return
      if (this.events.has(message.constructor)) {
        throw new Error('Packet is routed with when')
      }

      context.fireChannelRead(message)
      return
    }

    const chain = this.middlewareChain
    const outcome =
      chain === null
        ? bound(session, message)
        : chain(bound, session, message, this.lastRouteName)
    if (outcome !== undefined) this.settle(context, session, outcome)
  }

  /**
   * Tells listeners a connection came up
   * @param context the connection
   */
  public override channelActive(context: HandlerContext): void {
    if (!PacketDispatcher.shared(context.channel)) {
      const session = this.session(context.channel)
      if (session.waiting) PacketDispatcher.begin(session, false)
      else if (!PacketDispatcher.upgrading(context.channel)) {
        this.open(context, session)
      }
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
      session.abortPending('Session closed')
      if (!session.waiting && !session.arriving && session.markClosed()) {
        this.emit(context, session, Closed.now())
      }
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
    if (event instanceof WebSocketHandshakeComplete) {
      if (session.waiting) PacketDispatcher.begin(session, true)
      else if (PacketDispatcher.upgrading(context.channel)) {
        this.open(context, session)
      }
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
    if (session.peer !== null && session.isBusy) {
      if (!session.enqueue(message, message instanceof Closed)) {
        PacketDispatcher.hangUp(
          context,
          session,
          new Error('Session queue is full'),
        )
      }

      return
    }

    this.dispatchArrival(context, session, message, arrival)
  }

  /**
   * Runs one UDP session arrival directly
   * @param context the datagram channel
   * @param session who sent it
   * @param message packet or event
   * @param arrival original envelope if still needed
   */
  private dispatchArrival(
    context: HandlerContext,
    session: Session,
    message: object,
    arrival: Arrival | null,
  ): void {
    if (session.waiting) {
      if (message instanceof Opened) PacketDispatcher.begin(session, false)
      else if (!(message instanceof Closed)) {
        this.greet(context, session, message)
      }

      return
    }

    if (session.arriving) {
      if (message instanceof Closed) return

      PacketDispatcher.hangUp(
        context,
        session,
        new Error('Arrival is in progress'),
      )
      return
    }

    if (session.moving && !(message instanceof Closed)) return
    if (message instanceof Closed && !session.markClosed()) return

    if (message.constructor === Invalid) {
      this.emit(context, session, message)
      return
    }

    const bound = this.find(message)
    if (bound === null) {
      if (this.reserved(context, session, message)) return
      if (this.events.has(message.constructor)) {
        this.emit(context, session, message)
        return
      }

      context.fireChannelRead(arrival ?? Arrival.of(session, message))
      return
    }

    const chain = this.middlewareChain
    const outcome =
      chain === null
        ? bound(session, message)
        : chain(bound, session, message, this.lastRouteName)
    if (outcome !== undefined) this.settle(context, session, outcome)
  }

  /**
   * Drains packets queued behind a settled async peer handler
   * @param context the datagram channel
   * @param session the peer session
   */
  private drainPeer(context: HandlerContext, session: Session): void {
    session.endWork()
    while (!session.isBusy) {
      const next = session.dequeue()
      if (next === undefined) return
      if (typeof next !== 'object' || next === null) continue
      if (!session.active && !(next instanceof Closed)) continue

      try {
        this.dispatchArrival(context, session, next, null)
      } catch (error) {
        context.fireExceptionCaught(error)
      }
    }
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
      this.open(context, session)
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
   * Fires Opened, or hands in a move token and fires Moved
   * @param context the connection
   * @param session the connection that just came up
   */
  private open(context: HandlerContext, session: Session): void {
    const token = PacketDispatcher.pending(session)
    if (token === null) {
      this.emit(context, session, Opened.now())
      return
    }

    session.send(Arrive.of({ token }))
    this.emit(context, session, Moved.now())
  }

  /**
   * The move token a client brought to this connection, or null
   * @param session a new connection
   */
  private static pending(session: Session): string | null {
    if (session.handoff?.role !== 'client') return null

    const attributes = ReconnectingClient.of(session.channel)?.attributes
    const token = attributes?.get<string>(Handoff.token) ?? null
    if (token !== null) attributes?.delete<string>(Handoff.token)

    return token
  }

  /**
   * Handles a packet the protocol keeps for itself, true if it was one
   * @param context the connection
   * @param session who sent it
   * @param message a packet nothing handles
   */
  private reserved(
    context: HandlerContext,
    session: Session,
    message: object,
  ): boolean {
    if (message instanceof RpcReply) {
      session.settleRpc(message)
      return true
    }

    if (message instanceof RpcRequest) {
      this.handleRpc(context, session as Session<U>, message)
      return true
    }

    if (message instanceof Move) {
      this.follow(context, session, message)
      return true
    }

    if (message instanceof Arrive) {
      this.land(context, session as Session<U>, message)
      return true
    }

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
   * Unwraps an RPC request, invokes its matched route and replies with the result
   * @param context the connection
   * @param session who sent the request
   * @param request correlation envelope carrying the encoded request packet
   */
  private handleRpc(
    context: HandlerContext,
    session: Session<U>,
    request: RpcRequest,
  ): void {
    if (session.address !== null && session.peer === null) return

    const protocol = session.protocol
    const terms = protocol?.calls ?? null
    if (protocol === null || terms === null) {
      this.replyError(session, request.id, 'Protocol has no RPC')
      return
    }

    if (terms.maxBody !== null && request.body.length > terms.maxBody) {
      this.replyError(session, request.id, 'Request is too large')
      return
    }

    const buffer = ByteBuf.wrapInto(request.body, PacketDispatcher.rpcBuffer)
    let inner: object | null
    let remaining: number
    try {
      inner = protocol.decodeInner(buffer)
      remaining = buffer.readableBytes
    } catch (error) {
      buffer.clearBacking()
      protocol.clearFailurePolicy()
      let message: string
      if (error instanceof DecoderError) {
        message = error.message
      } else if (terms.exposeErrors) {
        message = error instanceof Error ? error.message : 'Packet is invalid'
      } else {
        message = 'Packet is invalid'
        context.fireExceptionCaught(error)
      }

      this.recordInvalidRpc(context, session, protocol, request.id, message)
      return
    }

    buffer.clearBacking()
    if (inner === null || remaining > 0) {
      this.recordInvalidRpc(
        context,
        session,
        protocol,
        request.id,
        'Packet is invalid',
      )
      return
    }

    if (
      inner instanceof RpcRequest ||
      inner instanceof RpcReply ||
      inner instanceof Hello ||
      inner instanceof Welcome ||
      inner instanceof Refused ||
      inner instanceof Move ||
      inner instanceof Arrive
    ) {
      this.replyError(session, request.id, 'Packet is reserved')
      return
    }

    const bound = this.find(inner)
    if (bound === null) {
      this.replyError(session, request.id, 'Packet is unhandled')
      return
    }

    let outcome: unknown
    const chain = this.middlewareChain
    try {
      outcome =
        chain === null
          ? bound(session, inner)
          : chain(bound, session, inner, this.lastRouteName)
    } catch (error) {
      this.failRpc(context, session, terms.exposeErrors, request.id, error)
      return
    }

    if (outcome instanceof Promise) {
      const channel = context.channel
      const shared = PacketDispatcher.shared(channel)
      const paused = channel.isActive && !shared
      const serializePeer = shared && session.peer !== null

      if (paused) channel.pauseReads()
      if (serializePeer) session.beginWork()
      outcome.then(
        (value: unknown): void => {
          try {
            this.finishRpc(context, session, protocol, request.id, value)
          } catch (error) {
            context.fireExceptionCaught(error)
          } finally {
            if (paused) channel.resumeReads()
            else if (serializePeer) this.drainPeer(context, session)
          }
        },
        (error: unknown): void => {
          try {
            this.failRpc(
              context,
              session,
              terms.exposeErrors,
              request.id,
              error,
            )
          } catch (failure) {
            context.fireExceptionCaught(failure)
          } finally {
            if (paused) channel.resumeReads()
            else if (serializePeer) this.drainPeer(context, session)
          }
        },
      )
      return
    }

    this.finishRpc(context, session, protocol, request.id, outcome)
  }

  /**
   * Sends the RPC reply envelope for a completed route invocation
   * @param context the connection
   * @param session who sent the request
   * @param protocol protocol encoding the reply packet
   * @param id correlation id from the request
   * @param outcome value returned by the handler or its guards
   */
  private finishRpc(
    context: HandlerContext,
    session: Session<U>,
    protocol: Protocol,
    id: number,
    outcome: unknown,
  ): void {
    if (!session.active) return

    if (outcome instanceof Blocked) {
      this.emit(context, session, outcome)
      this.replyError(session, id, outcome.reason)
      return
    }

    if (typeof outcome !== 'object' || outcome === null) {
      this.replyError(session, id, 'Handler returned no reply')
      return
    }

    let body: Uint8Array | null
    try {
      body = protocol.encodeInner(outcome)
    } catch (error) {
      if (protocol.calls?.exposeErrors === false) {
        this.replyError(session, id, 'Request failed')
        context.fireExceptionCaught(error)
        return
      }

      this.replyError(
        session,
        id,
        error instanceof Error ? error.message : 'Encoding failed',
      )
      return
    }

    if (body === null) {
      this.replyError(session, id, 'Reply is unknown')
      return
    }

    const reply = RpcReply.of({ id, ok: true, body, error: '' })
    let encoded: Uint8Array | null
    try {
      encoded = protocol.encode(reply)
    } catch (error) {
      if (protocol.calls?.exposeErrors === false) {
        this.replyError(session, id, 'Request failed')
        context.fireExceptionCaught(error)
        return
      }

      this.replyError(
        session,
        id,
        error instanceof Error ? error.message : 'Encoding failed',
      )
      return
    }

    if (encoded === null) {
      this.replyError(session, id, 'Reply is unknown')
      return
    }

    session.sendEncoded(reply, encoded)
  }

  /**
   * Records a malformed RPC body strike
   * @param context the connection
   * @param session who sent the request
   * @param protocol protocol carrying the invalid policy
   * @param id correlation id from the request
   * @param message failure description
   */
  private recordInvalidRpc(
    context: HandlerContext,
    session: Session,
    protocol: Protocol,
    id: number,
    message: string,
  ): void {
    const count = session.recordInvalid()
    this.replyError(session, id, message)

    if (protocol.invalid.action === 'close') {
      void session.close()
      return
    }

    const limit = protocol.invalid.maxPerSession
    if (limit > 0 && count >= limit) {
      PacketDispatcher.hangUp(
        context,
        session,
        new DecoderError('Too many invalid packets'),
      )
    }
  }

  /**
   * Replies to a failed RPC handler according to the error exposure setting
   * @param context the connection
   * @param session who sent the request
   * @param exposeErrors whether raw handler error text may be returned
   * @param id correlation id from the request
   * @param error what the handler threw
   */
  private failRpc(
    context: HandlerContext,
    session: Session,
    exposeErrors: boolean,
    id: number,
    error: unknown,
  ): void {
    if (!exposeErrors) {
      this.replyError(session, id, 'Request failed')
      context.fireExceptionCaught(error)
      return
    }

    this.replyError(
      session,
      id,
      error instanceof Error ? error.message : 'Handler failed',
    )
  }

  /**
   * Sends an RPC error reply truncated to the wire error limit
   * @param session who sent the request
   * @param id correlation id from the request
   * @param message failure description
   */
  private replyError(session: Session, id: number, message: string): void {
    if (!session.active) return

    session.send(
      RpcReply.of({
        id,
        ok: false,
        body: PacketDispatcher.emptyBytes,
        error: PacketDispatcher.truncate(message, 256),
      }),
    )
  }

  /**
   * Truncates a string without splitting a trailing UTF-16 surrogate pair
   * @param text string to trim
   * @param limit maximum UTF-16 code units
   */
  private static truncate(text: string, limit: number): string {
    if (text.length <= limit) return text

    const code = text.charCodeAt(limit - 1)
    return code >= 0xd800 && code <= 0xdbff
      ? text.slice(0, limit - 1)
      : text.slice(0, limit)
  }

  /**
   * Pre-composes middleware layers into one runner, specialising 1 and 2 layers
   * @param middlewares registered middleware layers in execution order
   */
  private static composeMiddleware(
    middlewares: readonly PacketMiddleware<never>[],
  ): MiddlewareRunner | null {
    const count = middlewares.length
    if (count === 0) return null

    if (count === 1) {
      const first = middlewares[0] as PacketMiddleware<unknown>
      return (
        bound: Bound,
        session: Session,
        message: object,
        route: string,
      ): unknown => {
        const context: MiddlewareContext<unknown> = {
          session,
          packet: message,
          route,
        }
        let outcome: unknown = undefined
        let pending: Promise<void> | null = null
        let called = false

        const next = (): void | Promise<void> => {
          if (called) throw new Error('Next is already called')

          called = true
          const result = bound(session, message)
          if (result instanceof Promise) {
            pending = result.then((value: unknown): void => {
              outcome = value
            })
            return pending
          }

          outcome = result
          return
        }

        const result = first(context, next)
        const finished = result instanceof Promise ? result : pending
        if (finished instanceof Promise) {
          return finished.then((): unknown => outcome)
        }

        return outcome
      }
    }

    if (count === 2) {
      const first = middlewares[0] as PacketMiddleware<unknown>
      const second = middlewares[1] as PacketMiddleware<unknown>
      return (
        bound: Bound,
        session: Session,
        message: object,
        route: string,
      ): unknown => {
        const context: MiddlewareContext<unknown> = {
          session,
          packet: message,
          route,
        }
        let outcome: unknown = undefined
        let pending: Promise<void> | null = null
        let called1 = false
        let called2 = false

        const next2 = (): void | Promise<void> => {
          if (called2) throw new Error('Next is already called')

          called2 = true
          const result = bound(session, message)
          if (result instanceof Promise) {
            pending = result.then((value: unknown): void => {
              outcome = value
            })
            return pending
          }

          outcome = result
          return
        }

        const next1 = (): void | Promise<void> => {
          if (called1) throw new Error('Next is already called')

          called1 = true
          const result = second(context, next2)
          if (result instanceof Promise) {
            pending = result
            return result
          }

          return pending ?? undefined
        }

        const result = first(context, next1)
        const finished = result instanceof Promise ? result : pending
        if (finished instanceof Promise) {
          return finished.then((): unknown => outcome)
        }

        return outcome
      }
    }

    const list = [...middlewares] as PacketMiddleware<unknown>[]
    return (
      bound: Bound,
      session: Session,
      message: object,
      route: string,
    ): unknown => {
      const context: MiddlewareContext<unknown> = {
        session,
        packet: message,
        route,
      }
      let outcome: unknown = undefined
      let pending: Promise<void> | null = null

      const invoke = (index: number): void | Promise<void> => {
        if (index >= list.length) {
          const result = bound(session, message)
          if (result instanceof Promise) {
            const tracked = result.then((value: unknown): void => {
              outcome = value
            })
            pending = tracked
            return tracked
          }

          outcome = result
          return
        }

        const middleware = list[index]
        if (middleware === undefined) return invoke(index + 1)

        let called = false
        const next = (): void | Promise<void> => {
          if (called) throw new Error('Next is already called')

          called = true
          return invoke(index + 1)
        }

        const result = middleware(context, next)
        if (result instanceof Promise) {
          pending = result
          return result
        }

        return pending ?? undefined
      }

      const finished = invoke(0)
      if (finished instanceof Promise) {
        return finished.then((): unknown => outcome)
      }

      return outcome
    }
  }

  /**
   * Follows the server to another shard, carrying the token along
   * @param context the connection
   * @param session the connection being left
   * @param move where to go
   */
  private follow(context: HandlerContext, session: Session, move: Move): void {
    const handoff = session.handoff
    if (handoff?.role !== 'client') {
      PacketDispatcher.hangUp(context, session, new Error('Move is unexpected'))
      return
    }

    if (!Number.isInteger(move.port) || move.port < 1 || move.port > 65535) {
      PacketDispatcher.hangUp(
        context,
        session,
        new Error('Move port is invalid'),
      )
      return
    }

    const explicitHost =
      move.host.length > 0 ? PacketDispatcher.normaliseHost(move.host) : ''
    if (explicitHost === null) {
      PacketDispatcher.hangUp(
        context,
        session,
        new Error('Move host is invalid'),
      )
      return
    }

    const client = ReconnectingClient.of(session.channel)
    if (client === null) {
      session.leave()
      if (this.events.has(Move)) {
        this.emit(context, session, move)
        return
      }

      PacketDispatcher.hangUp(
        context,
        session,
        new Error('Move needs a reconnecting client'),
      )
      return
    }

    const currentRaw = 'hostname' in client.target ? client.target.hostname : ''
    const currentHost =
      currentRaw.length > 0 ? PacketDispatcher.normaliseHost(currentRaw) : null
    const hostname = explicitHost.length > 0 ? explicitHost : currentHost
    if (hostname === null || hostname.length === 0) {
      PacketDispatcher.hangUp(context, session, new Error('Move needs a host'))
      return
    }

    if (
      explicitHost.length > 0 &&
      !handoff.allowCrossHostMove &&
      (currentHost === null || explicitHost !== currentHost)
    ) {
      PacketDispatcher.hangUp(
        context,
        session,
        new Error('Move host is refused'),
      )
      return
    }

    session.leave()
    if (this.events.has(Move)) this.emit(context, session, move)

    client.attributes.set<string>(Handoff.token, move.token)
    client.redirect({ hostname, port: move.port })
  }

  /**
   * Validates and canonicalises a redirect hostname without IPv6 brackets, or null
   * @param host candidate hostname or IP literal
   */
  private static normaliseHost(host: string): string | null {
    if (host.length === 0 || host.length > 253) return null
    if (!PacketDispatcher.validMoveHost.test(host)) return null

    let candidate: string
    if (host.includes(':')) {
      if (host.startsWith('[')) {
        if (!host.endsWith(']')) return null
        candidate = host
      } else {
        if (host.includes('[') || host.includes(']')) return null
        candidate = `[${host}]`
      }
    } else {
      if (host.includes('[') || host.includes(']')) return null

      const labels = host.split('.')
      for (const label of labels) {
        if (
          label.length === 0 ||
          label.length > 63 ||
          label.startsWith('-') ||
          label.endsWith('-')
        ) {
          return null
        }
      }

      candidate = host
    }

    let probe: URL
    try {
      probe = new URL(`http://${candidate}:80`)
    } catch {
      return null
    }

    if (
      probe.username.length > 0 ||
      probe.password.length > 0 ||
      probe.pathname !== '/' ||
      probe.search.length > 0 ||
      probe.hash.length > 0 ||
      probe.port.length > 0 ||
      probe.hostname.length === 0
    ) {
      return null
    }

    const resolved = probe.hostname
    if (resolved.startsWith('[') && resolved.endsWith(']')) {
      return resolved.slice(1, -1)
    }

    return resolved
  }

  /**
   * Picks up a player who handed in a move token
   * @param context the connection
   * @param session the player's new connection
   * @param packet their token
   */
  private land(
    context: HandlerContext,
    session: Session<U>,
    packet: Arrive,
  ): void {
    const handoff = session.handoff
    if (handoff === null || session.user !== null || session.arriving) {
      PacketDispatcher.hangUp(
        context,
        session,
        new Error('Arrival is unexpected'),
      )
      return
    }

    const source =
      session.peer?.address.hostname ??
      session.address?.hostname ??
      context.channel.remoteAddress
    const allowed = handoff.allow(source)
    if (allowed === false) {
      PacketDispatcher.hangUp(
        context,
        session,
        new Error('Too many arrival attempts'),
      )
      return
    }

    session.beginArrival()
    const work =
      allowed === true
        ? this.landed(context, session, handoff, packet.token)
        : this.checkAndLand(context, session, handoff, packet.token, allowed)
    this.hold(context, work, session)
  }

  /**
   * Awaits an async arrival rate limit check before claiming the player
   * @param context the connection
   * @param session the player's new connection
   * @param handoff how players move between shards
   * @param token from their old shard
   * @param allowed pending rate limit decision
   */
  private async checkAndLand(
    context: HandlerContext,
    session: Session<U>,
    handoff: Handoff,
    token: string,
    allowed: Promise<boolean>,
  ): Promise<void> {
    let ok: boolean
    try {
      ok = await allowed
    } catch (cause) {
      session.finishArrival()
      if (!session.active) {
        if (session.markClosed()) this.emit(context, session, Closed.now())
        return
      }

      PacketDispatcher.hangUp(
        context,
        session,
        new Error('Arrival failed', { cause }),
      )
      return
    }

    if (!ok) {
      session.finishArrival()
      if (!session.active) {
        if (session.markClosed()) this.emit(context, session, Closed.now())
        return
      }

      PacketDispatcher.hangUp(
        context,
        session,
        new Error('Too many arrival attempts'),
      )
      return
    }

    await this.landed(context, session, handoff, token)
  }

  /**
   * Settles a player's arrival
   * @param context the connection
   * @param session the player's new connection
   * @param handoff how players move between shards
   * @param token from their old shard
   */
  private async landed(
    context: HandlerContext,
    session: Session<U>,
    handoff: Handoff,
    token: string,
  ): Promise<void> {
    let landing: Landing
    try {
      landing = await handoff.land(token)
    } catch (cause) {
      session.finishArrival()
      if (!session.active) {
        if (session.markClosed()) this.emit(context, session, Closed.now())
        return
      }

      PacketDispatcher.hangUp(
        context,
        session,
        new Error('Arrival failed', { cause }),
      )
      return
    }

    session.finishArrival()
    if (!session.active) {
      if (landing.arrived && session.user === null) {
        session.user = landing.state as U
      }

      if (session.markClosed()) this.emit(context, session, Closed.now())
      return
    }

    if (session.user !== null) return

    if (landing.arrived) {
      session.user = landing.state as U
      this.emit(context, session, Moved.now())
      return
    }

    if (landing.move === null) {
      PacketDispatcher.hangUp(context, session, new Error('Player is lost'))
      return
    }

    session.leave()
    session.send(landing.move)
    void session.close()
    if (landing.cause !== null) {
      context.fireExceptionCaught(
        new Error('Claim failed', { cause: landing.cause }),
      )
    }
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
    PacketDispatcher.hangUp(context, session, error)
  }

  /**
   * Hangs up and reports what went wrong
   * @param context the connection
   * @param session who to hang up on
   * @param error what went wrong
   */
  private static hangUp(
    context: HandlerContext,
    session: Session,
    error: Error,
  ): void {
    void session.close()
    context.fireExceptionCaught(error)
  }

  /**
   * The method for a packet, or null
   * @param message a packet
   */
  private find(message: object): Bound | null {
    const type: unknown = message.constructor
    if (!this.hasKeyed) {
      if (type !== this.lastType) {
        this.lastType = type
        const bound = this.typed.get(type) ?? null
        this.lastTyped = bound
        this.lastRouteName =
          bound === null ? '' : (this.routeNames.get(bound) ?? '')
      }

      return this.lastTyped
    }

    if (type !== this.lastType) {
      this.lastType = type
      this.lastKeys = this.keyed.get(type) ?? null
      const typed = this.typed.get(type) ?? null
      this.lastTyped = typed
      this.lastTypedName =
        typed === null ? '' : (this.routeNames.get(typed) ?? '')
    }

    if (this.lastKeys !== null) {
      const keyed = this.lastKeys.get((message as Keyed).route)
      if (keyed !== undefined) {
        if (keyed !== this.lastKeyedBound) {
          this.lastKeyedBound = keyed
          this.lastKeyedName = this.routeNames.get(keyed) ?? ''
        }

        this.lastRouteName = this.lastKeyedName
        return keyed
      }
    }

    this.lastRouteName = this.lastTypedName
    return this.lastTyped
  }

  /**
   * Deals with what a handler gave back
   * @param context the connection
   * @param session who sent the packet
   * @param outcome what the handler or its guards gave back
   */
  private settle(
    context: HandlerContext,
    session: Session,
    outcome: unknown,
  ): void {
    if (outcome instanceof Blocked) this.emit(context, session, outcome)
    else if (outcome instanceof Promise) {
      this.hold(context, outcome as Promise<unknown>, session)
    }
  }

  /**
   * Holds later reads back while an async handler runs
   * @param context the connection
   * @param outcome what the handler is still doing
   * @param session who sent the packet, or null
   */
  private hold(
    context: HandlerContext,
    outcome: Promise<unknown>,
    session: Session | null = null,
  ): void {
    const channel = context.channel
    const shared = PacketDispatcher.shared(channel)
    const paused = channel.isActive && !shared
    const serializePeer = shared && session !== null && session.peer !== null

    if (paused) channel.pauseReads()
    if (serializePeer) session.beginWork()
    if ((paused || serializePeer) && session !== null) {
      let slot = session.holdSlot
      if (slot === null) {
        slot = this.createHoldSlot(session)
        session.holdSlot = slot
      }

      if (!slot.busy && slot.owner === this) {
        slot.busy = true
        slot.peer = serializePeer
        slot.context = context
        outcome.then(slot.fulfilled, slot.rejected)
        return
      }
    }

    outcome.then(
      (value: unknown): void => {
        try {
          if (session !== null && value instanceof Blocked) {
            this.emit(context, session, value)
          }
        } catch (error) {
          context.fireExceptionCaught(error)
        } finally {
          if (paused) channel.resumeReads()
          else if (serializePeer) this.drainPeer(context, session)
        }
      },
      (error: unknown): void => {
        try {
          context.fireExceptionCaught(error)
        } finally {
          if (paused) channel.resumeReads()
          else if (serializePeer) this.drainPeer(context, session)
        }
      },
    )
  }

  /**
   * Builds reusable promise settlement callbacks for one session
   * @param session connection or peer owning the slot
   */
  private createHoldSlot(session: Session): HoldSlot {
    const slot: HoldSlot = {
      owner: this,
      busy: false,
      peer: false,
      context: null,
      fulfilled: (value: unknown): void => {
        const active = slot.context
        const drain = slot.peer
        slot.context = null
        slot.peer = false
        slot.busy = false
        if (active === null) return

        try {
          if (value instanceof Blocked) this.emit(active, session, value)
        } catch (error) {
          active.fireExceptionCaught(error)
        } finally {
          if (drain) this.drainPeer(active, session)
          else active.channel.resumeReads()
        }
      },
      rejected: (error: unknown): void => {
        const active = slot.context
        const drain = slot.peer
        slot.context = null
        slot.peer = false
        slot.busy = false
        if (active === null) return

        try {
          active.fireExceptionCaught(error)
        } finally {
          if (drain) this.drainPeer(active, session)
          else active.channel.resumeReads()
        }
      },
    }
    return slot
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
    if (rest !== null) this.hold(context, rest, session)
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
   * Collects class-level guard plans from base classes down to the concrete class
   * @param prototypes prototype chain from derived to base
   * @param handler instance being registered
   */
  private collectClassPlans(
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
  private buildGuard(plan: GuardPlan, base: string): Guard {
    if (plan.length === 0) return plan(base)

    const seen = this.labels.get(base) ?? 0
    this.labels.set(base, seen + 1)
    return plan(seen === 0 ? base : `${base}#${String(seen)}`, this.slots++)
  }

  /**
   * Files one method under its packet class and key
   * @param handler the instance it runs on
   * @param name the method's name, looked up on the instance
   * @param route what the method answers to
   * @param classGuards class-level guards prepended for packet routes
   */
  private register(
    handler: object,
    name: string,
    route: Route,
    classGuards: readonly Guard[],
  ): void {
    const method: unknown = Reflect.get(handler, name)
    const target: Route['method'] =
      typeof method === 'function' ? (method as Route['method']) : route.method
    const call: Bound = (session: Session, packet: unknown): unknown =>
      target.call(handler, session, packet)

    const plans = Guards.shared.plans(route.method)
    if (route.event && plans.length > 0) {
      throw new Error('Event cannot be guarded')
    }

    const base = `${handler.constructor.name}.${name}`
    const methodGuards = plans.map((plan: GuardPlan): Guard =>
      this.buildGuard(plan, base),
    )
    const guards =
      classGuards.length === 0
        ? methodGuards
        : [...classGuards, ...methodGuards]
    const bound = GuardChain.wrap(call, guards)
    this.lastType = null
    this.lastKeys = null
    this.lastTyped = null
    this.lastRouteName = ''
    this.lastTypedName = ''
    this.lastKeyedBound = null
    this.lastKeyedName = ''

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

      this.routeNames.set(bound, base)
      this.typed.set(route.type, bound)
      return
    }

    const keys = this.keyed.get(route.type) ?? new Map<string | number, Bound>()
    if (keys.has(route.key)) throw new Error('Packet is already handled')
    this.routeNames.set(bound, `${base}:${String(route.key)}`)
    keys.set(route.key, bound)
    this.keyed.set(route.type, keys)
    this.hasKeyed = true
  }
}
