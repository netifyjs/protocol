import { ByteBuf, DecoderError, type HandlerContext } from '@netifyjs/netify'

import { Arrive, Move } from '../../../handoff/packets/index.ts'
import { Hello, Refused, Welcome } from '../../../handshake/packets/index.ts'
import type { Protocol } from '../../../protocol/index.ts'
import { RpcReply, RpcRequest } from '../../../rpc/packets/index.ts'
import { Blocked, Invalid } from '../../event/index.ts'
import type { Session } from '../../session/client/index.ts'
import { EventDispatch } from '../events/index.ts'
import type { MiddlewareChain } from '../middleware/index.ts'
import type { RouteTable } from '../routes/index.ts'

/**
 * Decodes inbound RPC requests, invokes matched routes and encodes replies
 * @class
 */
export class RpcDispatch {
  /**
   * Empty payload reused for RPC error replies
   */
  private static readonly emptyBytes: Uint8Array = new Uint8Array(0)

  /**
   * Reusable byte buffer for synchronous RPC request decoding
   */
  private static readonly buffer: ByteBuf = ByteBuf.wrap(new Uint8Array(0))

  /**
   * Route table resolving inner request packets
   */
  private readonly routes: RouteTable

  /**
   * Middleware chain wrapping matched route handlers
   */
  private readonly middleware: MiddlewareChain

  /**
   * Lifecycle event dispatcher and peer queue drainer
   */
  private readonly events: EventDispatch

  /**
   * @param routes route table resolving inner packets
   * @param middleware middleware chain around matched handlers
   * @param events lifecycle event and peer queue coordinator
   */
  public constructor(
    routes: RouteTable,
    middleware: MiddlewareChain,
    events: EventDispatch,
  ) {
    this.routes = routes
    this.middleware = middleware
    this.events = events
  }

  /**
   * Unwraps an RPC request, invokes its matched route and replies with the result
   * @param context the connection
   * @param session who sent the request
   * @param request correlation envelope carrying the encoded request packet
   */
  public handle<U>(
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

    const buffer = ByteBuf.wrapInto(request.body, RpcDispatch.buffer)
    let inner: object | null
    let remaining: number
    try {
      inner = protocol.decodeInner(buffer)
      remaining = buffer.readableBytes
    } catch (error) {
      buffer.clearBacking()
      let message: string
      let decodeError: DecoderError
      if (error instanceof DecoderError) {
        message = error.message
        decodeError = error
      } else {
        protocol.clearFailurePolicy()
        if (terms.exposeErrors) {
          message = error instanceof Error ? error.message : 'Packet is invalid'
        } else {
          message = 'Packet is invalid'
          context.fireExceptionCaught(error)
        }

        decodeError = new DecoderError(message, { cause: error })
      }

      this.recordInvalid(
        context,
        session,
        protocol,
        request.id,
        request.body,
        decodeError,
        message,
      )
      return
    }

    buffer.clearBacking()
    if (inner === null || remaining > 0) {
      const message = 'Packet is invalid'
      this.recordInvalid(
        context,
        session,
        protocol,
        request.id,
        request.body,
        new DecoderError(message),
        message,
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

    const bound = this.routes.find(inner)
    if (bound === null) {
      this.replyError(session, request.id, 'Packet is unhandled')
      return
    }

    let outcome: unknown
    const chain = this.middleware.runner
    try {
      outcome =
        chain === null
          ? bound(session, inner)
          : chain(bound, session, inner, this.routes.lastRouteName)
    } catch (error) {
      this.fail(context, session, terms.exposeErrors, request.id, error)
      return
    }

    if (outcome instanceof Promise) {
      const channel = context.channel
      const shared = EventDispatch.shared(channel)
      const paused = channel.isActive && !shared
      const serializePeer = shared && session.peer !== null

      if (paused) channel.pauseReads()
      if (serializePeer) session.beginWork()

      outcome.then(
        (value: unknown): void => {
          try {
            this.finish(context, session, protocol, request.id, value)
          } catch (error) {
            context.fireExceptionCaught(error)
          } finally {
            if (paused) channel.resumeReads()
            else if (serializePeer) this.events.drainPeer(context, session)
          }
        },
        (error: unknown): void => {
          try {
            this.fail(context, session, terms.exposeErrors, request.id, error)
          } catch (failure) {
            context.fireExceptionCaught(failure)
          } finally {
            if (paused) channel.resumeReads()
            else if (serializePeer) this.events.drainPeer(context, session)
          }
        },
      )
      return
    }

    this.finish(context, session, protocol, request.id, outcome)
  }

  /**
   * Sends the RPC reply envelope for a completed route invocation
   * @param context the connection
   * @param session who sent the request
   * @param protocol protocol encoding the reply packet
   * @param id correlation id from the request
   * @param outcome value returned by the handler or its guards
   */
  private finish<U>(
    context: HandlerContext,
    session: Session<U>,
    protocol: Protocol,
    id: number,
    outcome: unknown,
  ): void {
    if (!session.active) return

    if (outcome instanceof Blocked) {
      this.events.emit(context, session, outcome)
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
   * Records a malformed RPC body strike and applies the packet invalid policy
   * @param context the connection
   * @param session who sent the request
   * @param protocol protocol carrying the invalid policy
   * @param id correlation id from the request
   * @param raw offending request body bytes
   * @param error decode error for the malformed body
   * @param message failure description
   */
  private recordInvalid(
    context: HandlerContext,
    session: Session,
    protocol: Protocol,
    id: number,
    raw: Uint8Array,
    error: DecoderError,
    message: string,
  ): void {
    const policy = protocol.policyFor(raw, true)
    this.replyError(session, id, message)

    if (policy.action === 'close') {
      EventDispatch.hangUp(context, session, error)
      return
    }

    const count = session.recordInvalid()
    if (policy.action === 'emit') {
      this.events.emit(context, session, Invalid.of(error, raw.slice(), count))
    }

    const limit = policy.maxPerSession
    if (limit > 0 && count >= limit) {
      EventDispatch.hangUp(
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
  private fail(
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
        body: RpcDispatch.emptyBytes,
        error: RpcDispatch.truncate(message, 256),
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
}
