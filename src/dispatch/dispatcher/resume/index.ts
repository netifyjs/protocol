import { ShardDownError, type HandlerContext } from '@netifyjs/netify'

import { type Move, Resume, Resumed } from '../../../control/index.ts'
import { PacketCodec } from '../../../protocol/codec/index.ts'
import { ReliableCodec } from '../../../protocol/reliable/index.ts'
import { Session } from '../../../session/client/session/index.ts'
import {
  Closed,
  Dropped,
  Opened,
  Restored,
  Returned,
} from '../../../session/event/index.ts'
import type { ResumeCarrier } from '../../../session/resume/carrier/index.ts'
import { ResumeFlow } from '../../../session/resume/flow/index.ts'
import { PeerSeat } from '../../../session/resume/peer/index.ts'
import type { ResumeSeat } from '../../../session/resume/seat/index.ts'
import { StreamSeat } from '../../../session/resume/stream/index.ts'
import { ResumeTerms } from '../../../session/resume/terms/index.ts'
import { EventDispatch } from '../events/index.ts'

/**
 * Brings dropped players back to their sessions
 * @class
 */
export class ResumeHandler {
  /**
   * Raises the lifecycle events
   */
  private readonly events: EventDispatch

  /**
   * @param events raises the lifecycle events
   */
  public constructor(events: EventDispatch) {
    this.events = events
  }

  /**
   * Hangs up on clients that can't resume, true if it did
   * @param context the connection
   * @param session the new connection
   */
  public static refuses(context: HandlerContext, session: Session): boolean {
    if (session.protocol?.resume?.role !== 'client') return false

    EventDispatch.hangUp(
      context,
      session,
      new Error('Resume needs ProtocolClient'),
    )
    return true
  }

  /**
   * Opens a session for a client that has none
   * @param context the connection
   * @param session the new connection
   */
  public start(context: HandlerContext, session: Session): void {
    const terms = session.protocol?.resume ?? null
    if (terms === null) return

    if (terms.isHalting) {
      void session.close()
      return
    }

    this.open(context, session, ResumeHandler.seatOf(session), terms)
  }

  /**
   * Finds or opens the session a client asks for
   * @param context the connection
   * @param session the new connection
   * @param message the client's first packet
   */
  public greet(
    context: HandlerContext,
    session: Session,
    message: object,
  ): void {
    const terms = session.protocol?.resume ?? null
    if (terms === null || session.internals.gone) return

    if (terms.isHalting) {
      void session.close()
      return
    }

    if (session.internals.searching) {
      EventDispatch.hangUp(context, session, new Error('Resume is repeated'))
      return
    }

    if (!(message instanceof Resume)) {
      session.internals.refuse()
      EventDispatch.hangUp(context, session, new Error('Resume is missing'))
      return
    }

    const seat = ResumeHandler.seatOf(session)
    const known = terms.find(message.token)
    if (known === null) {
      if (
        !ResumeTerms.isToken(message.token) ||
        (session.internals.handoff === null && !terms.keeps)
      ) {
        this.open(context, session, seat, terms)
        return
      }

      if (!terms.allows(session)) {
        EventDispatch.hangUp(
          context,
          session,
          new Error('Too many resume attempts'),
        )
        return
      }

      void this.search(context, session, seat, terms, message)
      return
    }

    if (
      !known.session.internals.matches(
        session.version,
        session.internals.agreements,
      ) ||
      !known.fits(seat, message.marks)
    ) {
      void known.session.close()
      this.open(context, session, seat, terms)
      return
    }

    this.bringBack(context, session, seat, known, message)
  }

  /**
   * Lets a dropped session wait, false if it's over
   * @param context the connection
   * @param session session that lost its connection
   */
  public drop(context: HandlerContext, session: Session): boolean {
    const carrier = session.internals.carrier
    if (carrier === null) return false

    carrier.detach()
    if (!carrier.canWait) return false

    carrier.park((): void => {
      this.finish(context, session)
    })
    this.events.raise(context, session, Dropped.now())
    return true
  }

  /**
   * Opens a new session
   * @param context the connection
   * @param session the new connection
   * @param seat where it sits
   * @param terms where resumable sessions are kept
   */
  private open(
    context: HandlerContext,
    session: Session,
    seat: ResumeSeat,
    terms: ResumeTerms,
  ): void {
    const carrier = terms.open(session)
    this.host(context, carrier)
    carrier.attach(seat)
    session.carry(carrier)

    carrier.speak(Resumed.of({ token: carrier.token, known: false, marks: [] }))
    this.events.emit(context, session, Opened.now())
  }

  /**
   * Looks for a session this server doesn't have
   * @param context pipeline context
   * @param session session on the new connection
   * @param seat the new connection
   * @param terms where sessions are kept
   * @param request what the client asked for
   */
  private async search(
    context: HandlerContext,
    session: Session,
    seat: ResumeSeat,
    terms: ResumeTerms,
    request: Resume,
  ): Promise<void> {
    session.internals.searching = true

    const move = await this.locate(context, session, request)
    if (move !== null) {
      session.internals.searching = false
      if (!session.active) return

      session.send(move)
      void session.close()
      return
    }

    let bytes: Uint8Array | null
    try {
      bytes = await terms.take(request.token)
      if (!session.active || terms.isHalting) {
        if (bytes !== null) await terms.putBack(request.token, bytes)

        void session.close()
        return
      }
    } catch (cause) {
      EventDispatch.hangUp(
        context,
        session,
        new Error('Session store failed', { cause }),
      )
      return
    }

    session.internals.searching = false

    try {
      if (bytes !== null) {
        this.restore(context, session, seat, terms, bytes, request)
        return
      }
    } catch (cause) {
      EventDispatch.hangUp(
        context,
        session,
        new Error('Restore failed', { cause }),
      )
      return
    }

    this.open(context, session, seat, terms)
  }

  /**
   * Finds the shard that has a session, or null
   * @param context pipeline context
   * @param session session on the new connection
   * @param request what the client asked for
   */
  private async locate(
    context: HandlerContext,
    session: Session,
    request: Resume,
  ): Promise<Move | null> {
    const shard = ResumeTerms.shardOf(request.token)
    const { handoff } = session.internals
    if (shard === null || handoff === null) return null

    try {
      return await handoff.reroute(shard, request.token)
    } catch (cause) {
      if (!(cause instanceof ShardDownError)) {
        context.fireExceptionCaught(new Error('Lookup failed', { cause }))
      }

      return null
    }
  }

  /**
   * Carries on with a session from an earlier server
   * @param context pipeline context
   * @param session session on the new connection
   * @param seat the new connection
   * @param terms where sessions are kept
   * @param bytes the packed session
   * @param request what the client asked for
   */
  private restore(
    context: HandlerContext,
    session: Session,
    seat: ResumeSeat,
    terms: ResumeTerms,
    bytes: Uint8Array,
    request: Resume,
  ): void {
    const record = terms.unpack(bytes)
    if (record === null) {
      this.open(context, session, seat, terms)
      return
    }

    const data: unknown = JSON.parse(record.data)
    const carrier = terms.adopt(session, request.token)
    let isBack = false
    try {
      isBack = carrier.loads(record, seat, request.marks)
    } finally {
      if (!isBack) terms.forget(carrier)
    }

    if (!isBack) {
      this.open(context, session, seat, terms)
      return
    }

    this.host(context, carrier)
    carrier.attach(seat)
    session.carry(carrier)
    session.internals.continue(record)
    carrier.speak(
      Resumed.of({ token: carrier.token, known: true, marks: carrier.marks() }),
    )
    carrier.replay(request.marks)

    this.events.emit(context, session, Restored.now(data))
  }

  /**
   * Lets a session raise events on its connection
   * @param context pipeline context
   * @param carrier the session
   */
  private host(context: HandlerContext, carrier: ResumeCarrier): void {
    carrier.report((event: object): void => {
      this.events.raise(context, carrier.session, event)
    })
  }

  /**
   * Moves a session over to the client's new connection
   * @param context the new connection
   * @param guest what the new connection had for a session
   * @param seat where the session sits from now on
   * @param carrier session coming back
   * @param request what the client asked for
   */
  private bringBack(
    context: HandlerContext,
    guest: Session,
    seat: ResumeSeat,
    carrier: ResumeCarrier,
    request: Resume,
  ): void {
    const { session } = carrier
    const old = carrier.isAttached ? carrier.seat : null
    if (old !== null) {
      carrier.detach()
      this.events.raise(context, session, Dropped.now())
      if (!session.active) {
        old.close()
        void guest.close()
        return
      }
    }

    Session.swap(session, guest)
    session.internals.rehold(context)
    seat.claim(session)
    old?.claim(guest)
    guest.internals.refuse()
    guest.internals.end()

    this.host(context, carrier)
    carrier.attach(seat)
    old?.close()

    carrier.speak(
      Resumed.of({ token: carrier.token, known: true, marks: carrier.marks() }),
    )

    try {
      carrier.replay(request.marks)
    } catch (cause) {
      EventDispatch.hangUp(
        context,
        session,
        new Error('Replay failed', { cause }),
      )
      return
    }

    this.events.raise(context, session, Returned.now())
  }

  /**
   * Ends a session nobody came back for
   * @param context the last connection
   * @param session session that ran out of time
   */
  private finish(context: HandlerContext, session: Session): void {
    session.internals.end()
    if (session.internals.markClosed()) {
      this.events.raise(context, session, Closed.now())
    }
  }

  /**
   * Where a session's connection sits
   * @param session the new connection
   */
  private static seatOf(session: Session): ResumeSeat {
    const { channel, peer } = session
    if (peer !== null) {
      const reliable = ReliableCodec.on(channel)
      if (reliable === null) throw new Error('Channel has no codec')

      const seat = new PeerSeat(peer, reliable)
      ResumeFlow.check(seat)
      return seat
    }

    const codec = PacketCodec.on(channel)
    if (codec === null) throw new Error('Channel has no codec')

    return new StreamSeat(channel, codec)
  }
}
