import {
  InboundHandlerAdapter,
  WebSocketHandshakeComplete,
  type Channel,
  type HandlerContext,
} from '@netifyjs/netify'

import { Arrive, Move } from '../../../shards/handoff/packets/index.ts'
import { RpcReply, RpcRequest } from '../../../session/rpc/packets/index.ts'
import { Arrival } from '../../arrival/index.ts'
import { Closed, Invalid, Opened } from '../../event/index.ts'
import type { PacketMiddleware } from '../../middleware/index.ts'
import { Session } from '../../session/client/index.ts'
import { EventDispatch } from '../events/index.ts'
import { HandoffHandler } from '../handoff/index.ts'
import { HandshakeHandler } from '../handshake/index.ts'
import { MiddlewareChain } from '../middleware/index.ts'
import { RouteTable } from '../routes/index.ts'
import { RpcDispatch } from '../rpc/index.ts'

/**
 * Hands each packet to the method decorated for it
 * @class
 */
export class PacketDispatcher<U = unknown> extends InboundHandlerAdapter {
  /**
   * Route table holding packet handlers, keyed routes and event listeners
   */
  private readonly routes: RouteTable

  /**
   * Middleware layers and their pre-composed runner
   */
  private readonly middleware: MiddlewareChain

  /**
   * Lifecycle event emitter and async hold coordinator
   */
  private readonly events: EventDispatch

  /**
   * Cross-shard redirect and arrival coordinator
   */
  private readonly handoff: HandoffHandler

  /**
   * Handshake version and feature negotiator
   */
  private readonly handshake: HandshakeHandler

  /**
   * Inbound RPC request decoder and responder
   */
  private readonly rpc: RpcDispatch

  /**
   * Session of the last connection read, or null
   */
  private lastSession: Session<U> | null

  /**
   * Starts with no handlers
   */
  private constructor() {
    super()

    this.lastSession = null
    this.routes = new RouteTable()
    this.middleware = new MiddlewareChain()
    this.events = new EventDispatch(
      this.routes,
      (context: HandlerContext, session: Session, message: object): void => {
        this.dispatchArrival(context, session, message, null)
      },
    )
    this.handoff = new HandoffHandler(this.routes, this.events)
    this.handshake = new HandshakeHandler(
      this.routes,
      this.events,
      this.handoff,
    )
    this.rpc = new RpcDispatch(this.routes, this.middleware, this.events)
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
    this.middleware.add(middleware)
    return this
  }

  /**
   * Registers every decorated method of a handler, calling its most derived version
   * @param handler an instance with decorated methods
   */
  public add<T extends object>(handler: T): this {
    this.routes.add(handler)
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
        this.handshake.greet(context, session, message)
        return
      }

      if (session.arriving) {
        EventDispatch.hangUp(
          context,
          session,
          new Error('Arrival is in progress'),
        )
        return
      }

      if (session.moving) return
    }

    if (message.constructor === Invalid) {
      this.events.emit(context, session, message)
      return
    }

    const bound = this.routes.find(message)
    if (bound === null) {
      if (this.reserved(context, session, message)) return
      if (this.routes.hasEvent(message.constructor)) {
        throw new Error('Packet is routed with when')
      }

      context.fireChannelRead(message)
      return
    }

    const chain = this.middleware.runner
    const outcome =
      chain === null
        ? bound(session, message)
        : chain(bound, session, message, this.routes.lastRouteName)
    if (outcome !== undefined) this.events.settle(context, session, outcome)
  }

  /**
   * Tells listeners a connection came up
   * @param context the connection
   */
  public override channelActive(context: HandlerContext): void {
    if (!EventDispatch.shared(context.channel)) {
      const session = this.session(context.channel)
      if (session.waiting) HandshakeHandler.begin(session, false)
      else if (!HandshakeHandler.upgrading(context.channel)) {
        this.handoff.open(context, session)
      }
    }

    context.fireChannelActive()
  }

  /**
   * Tells listeners a connection went away
   * @param context the connection
   */
  public override channelInactive(context: HandlerContext): void {
    if (!EventDispatch.shared(context.channel)) {
      const session = this.session(context.channel)
      session.abortPending('Session closed')
      if (!session.waiting && !session.arriving && session.markClosed()) {
        this.events.emit(context, session, Closed.now())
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
      if (session.waiting) HandshakeHandler.begin(session, true)
      else if (HandshakeHandler.upgrading(context.channel)) {
        this.handoff.open(context, session)
      }
    }

    this.events.emit(context, session, event)
    context.fireUserEventTriggered(event)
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
        EventDispatch.hangUp(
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
   * @param arrival original envelope, or null
   */
  private dispatchArrival(
    context: HandlerContext,
    session: Session,
    message: object,
    arrival: Arrival | null,
  ): void {
    if (session.waiting) {
      if (message instanceof Opened) HandshakeHandler.begin(session, false)
      else if (!(message instanceof Closed)) {
        this.handshake.greet(context, session, message)
      }

      return
    }

    if (session.arriving) {
      if (message instanceof Closed) return

      EventDispatch.hangUp(
        context,
        session,
        new Error('Arrival is in progress'),
      )
      return
    }

    if (session.moving && !(message instanceof Closed)) return
    if (message instanceof Closed && !session.markClosed()) return

    if (message.constructor === Invalid) {
      this.events.emit(context, session, message)
      return
    }

    const bound = this.routes.find(message)
    if (bound === null) {
      if (this.reserved(context, session, message)) return
      if (this.routes.hasEvent(message.constructor)) {
        this.events.emit(context, session, message)
        return
      }

      context.fireChannelRead(arrival ?? Arrival.of(session, message))
      return
    }

    const chain = this.middleware.runner
    const outcome =
      chain === null
        ? bound(session, message)
        : chain(bound, session, message, this.routes.lastRouteName)
    if (outcome !== undefined) this.events.settle(context, session, outcome)
  }

  /**
   * Handles a packet the protocol keeps for itself, true if handled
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
      this.rpc.handle<U>(context, session as Session<U>, message)
      return true
    }

    if (message instanceof Move) {
      this.handoff.follow(context, session, message)
      return true
    }

    if (message instanceof Arrive) {
      this.handoff.land<U>(context, session as Session<U>, message)
      return true
    }

    return this.handshake.handleRepeated(context, session, message)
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
}
