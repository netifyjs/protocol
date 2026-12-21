import {
  WebSocketChannel,
  type Channel,
  type HandlerContext,
} from '@netifyjs/netify'

import { PacketCodec } from '../../../protocol/codec/index.ts'
import {
  Hello,
  Refused,
  Welcome,
} from '../../../session/handshake/packets/index.ts'
import type { Handshake } from '../../../session/handshake/terms/index.ts'
import { Opened } from '../../event/index.ts'
import type { Session } from '../../session/client/index.ts'
import { EventDispatch } from '../events/index.ts'
import type { HandoffHandler } from '../handoff/index.ts'
import type { RouteTable } from '../routes/index.ts'

/**
 * Negotiates protocol version and features before normal packet dispatch
 * @class
 */
export class HandshakeHandler {
  /**
   * Route table checked for Refused event listeners
   */
  private readonly routes: RouteTable

  /**
   * Event dispatcher emitting Opened and Refused events
   */
  private readonly events: EventDispatch

  /**
   * Handoff handler completing connection open after client welcome
   */
  private readonly handoff: HandoffHandler

  /**
   * @param routes route table holding registered event listeners
   * @param events lifecycle event dispatcher
   * @param handoff handoff coordinator invoked after client welcome
   */
  public constructor(
    routes: RouteTable,
    events: EventDispatch,
    handoff: HandoffHandler,
  ) {
    this.routes = routes
    this.events = events
    this.handoff = handoff
  }

  /**
   * Opens the handshake by sending the client hello
   * @param session the new connection
   * @param upgraded whether a WebSocket upgrade just finished
   */
  public static begin(session: Session, upgraded: boolean): void {
    const handshake = session.handshake
    if (handshake?.role !== 'client') return
    if (!upgraded && HandshakeHandler.upgrading(session.channel)) return

    session.send(handshake.hello())
  }

  /**
   * Whether a WebSocket upgrade still has to finish before anything is sent
   * @param channel the connection
   */
  public static upgrading(channel: Channel): boolean {
    return (
      !(channel instanceof WebSocketChannel) &&
      PacketCodec.on(channel)?.framed() === true
    )
  }

  /**
   * Hangs up on a session that broke the handshake
   * @param context the connection
   * @param session who broke it
   * @param error what went wrong
   */
  public static drop(
    context: HandlerContext,
    session: Session,
    error: Error,
  ): void {
    session.refuse()
    EventDispatch.hangUp(context, session, error)
  }

  /**
   * Settles the handshake with a packet received before completion
   * @param context the connection
   * @param session who sent it
   * @param message what they sent
   */
  public greet(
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
        HandshakeHandler.drop(context, session, new Error(reason))
        return
      }

      session.agree(message.version, message.features)
      this.handoff.open(context, session)
      return
    }

    if (message instanceof Refused) {
      session.refuse()
      void session.close()

      if (this.routes.hasEvent(Refused)) {
        this.events.emit(context, session, message)
      } else {
        context.fireExceptionCaught(
          new Error('Version is refused', { cause: message }),
        )
      }

      return
    }

    HandshakeHandler.drop(context, session, new Error('Welcome is missing'))
  }

  /**
   * Drops a session on a repeated handshake packet, true if handled
   * @param context the connection
   * @param session who sent it
   * @param message unhandled packet
   */
  public handleRepeated(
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

    HandshakeHandler.drop(context, session, new Error('Handshake is repeated'))
    return true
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
    this.events.emit(context, session, Opened.now())
  }
}
