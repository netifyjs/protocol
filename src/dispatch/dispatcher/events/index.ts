import {
  DatagramChannel,
  type Channel,
  type HandlerContext,
} from '@netifyjs/netify'

import type { Handler } from '../../../guard/chain/index.ts'
import { Blocked, Closed } from '../../../session/event/index.ts'
import type { Session } from '../../../session/client/session/index.ts'
import type { HoldSlot } from '../../../session/client/hold/index.ts'
import type { RouteTable } from '../routes/index.ts'

/**
 * Emits lifecycle events and holds stream reads or peer queues behind async handlers
 * @class
 */
export class EventDispatch {
  /**
   * Registered event listeners and packet routes
   */
  private readonly routes: RouteTable

  /**
   * Dispatches a dequeued arrival for a reliable UDP peer
   */
  private readonly onArrival: (
    context: HandlerContext,
    session: Session,
    message: object,
  ) => void

  /**
   * @param routes route table holding registered event listeners
   * @param onArrival callback dispatching one drained peer arrival
   */
  public constructor(
    routes: RouteTable,
    onArrival: (
      context: HandlerContext,
      session: Session,
      message: object,
    ) => void,
  ) {
    this.routes = routes
    this.onArrival = onArrival
  }

  /**
   * Whether every UDP peer shares this datagram channel
   * @param channel any channel
   */
  public static shared(channel: Channel): boolean {
    return channel instanceof DatagramChannel
  }

  /**
   * Hangs up and reports what went wrong
   * @param context the connection
   * @param session who to hang up on
   * @param error what went wrong
   */
  public static hangUp(
    context: HandlerContext,
    session: Session,
    error: Error,
  ): void {
    void session.close()
    context.fireExceptionCaught(error)
  }

  /**
   * Runs every listener of an event in the order they were added
   * @param context the connection
   * @param session whose event it is
   * @param event what happened
   */
  public emit(context: HandlerContext, session: Session, event: unknown): void {
    if (typeof event !== 'object' || event === null) return

    const type: unknown = event.constructor
    const listeners = this.routes.listeners(type)
    if (listeners === undefined) {
      if (this.routes.hasPacket(type)) {
        throw new Error('Event is routed with on')
      }

      return
    }

    const rest = EventDispatch.run(listeners, 0, session, event)
    if (rest !== null) this.hold(context, rest, session)
  }

  /**
   * Emits an event once a peer's running handler is done
   * @param context the connection
   * @param session whose event it is
   * @param event what happened
   */
  public raise(context: HandlerContext, session: Session, event: object): void {
    if (session.peer !== null && session.internals.isBusy) {
      session.internals.enqueue(event, true)
      return
    }

    this.emit(context, session, event)
  }

  /**
   * Deals with what a handler gave back
   * @param context the connection
   * @param session who sent the packet
   * @param outcome what the handler or its guards gave back
   */
  public settle(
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
  public hold(
    context: HandlerContext,
    outcome: Promise<unknown>,
    session: Session | null = null,
  ): void {
    const channel = context.channel
    const shared = EventDispatch.shared(channel)
    const carrier = shared ? null : (session?.internals.carrier ?? null)
    const paused = (channel.isActive || carrier !== null) && !shared
    const serializePeer = shared && session !== null && session.peer !== null

    if (carrier !== null) carrier.pause()
    else if (paused) channel.pauseReads()

    if (serializePeer) session.internals.beginWork()

    if ((paused || serializePeer) && session !== null) {
      let slot = session.internals.holdSlot
      if (slot === null) {
        slot = this.createHoldSlot(session)
        session.internals.holdSlot = slot
      }

      if (!slot.busy && slot.owner === this) {
        slot.busy = true
        slot.peer = serializePeer
        slot.context = context
        slot.carrier = carrier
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
          if (carrier !== null) carrier.resume()
          else if (paused) channel.resumeReads()
          else if (serializePeer) this.drainPeer(context, session)
        }
      },
      (error: unknown): void => {
        try {
          context.fireExceptionCaught(error)
        } finally {
          if (carrier !== null) carrier.resume()
          else if (paused) channel.resumeReads()
          else if (serializePeer) this.drainPeer(context, session)
        }
      },
    )
  }

  /**
   * Drains packets queued behind a settled async peer handler
   * @param context the datagram channel
   * @param session the peer session
   */
  public drainPeer(context: HandlerContext, session: Session): void {
    session.internals.endWork()
    this.release(context, session)
  }

  /**
   * Hands on packets a peer had to wait with
   * @param context the datagram channel
   * @param session the peer session
   */
  public release(context: HandlerContext, session: Session): void {
    while (!session.waiting && !session.internals.isBusy) {
      const next = session.internals.dequeue()
      if (next === undefined) return
      if (typeof next !== 'object' || next === null) continue
      if (!session.active && !(next instanceof Closed)) continue

      try {
        this.onArrival(context, session, next)
      } catch (error) {
        context.fireExceptionCaught(error)
      }
    }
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
      carrier: null,
      fulfilled: (value: unknown): void => {
        const active = slot.context
        const drain = slot.peer
        const carrier = slot.carrier
        slot.context = null
        slot.carrier = null
        slot.peer = false
        slot.busy = false
        if (active === null) return

        try {
          if (value instanceof Blocked) this.emit(active, session, value)
        } catch (error) {
          active.fireExceptionCaught(error)
        } finally {
          if (drain) this.drainPeer(active, session)
          else if (carrier !== null) carrier.resume()
          else active.channel.resumeReads()
        }
      },
      rejected: (error: unknown): void => {
        const active = slot.context
        const drain = slot.peer
        const carrier = slot.carrier
        slot.context = null
        slot.carrier = null
        slot.peer = false
        slot.busy = false
        if (active === null) return

        try {
          active.fireExceptionCaught(error)
        } finally {
          if (drain) this.drainPeer(active, session)
          else if (carrier !== null) carrier.resume()
          else active.channel.resumeReads()
        }
      },
    }
    return slot
  }

  /**
   * Calls listeners from one on, waiting for any that return a promise
   * @param listeners every listener of the event
   * @param from the first one to call
   * @param session the connection's session
   * @param event what happened
   */
  private static run(
    listeners: readonly Handler[],
    from: number,
    session: Session,
    event: unknown,
  ): Promise<void> | null {
    for (let index = from; index < listeners.length; index++) {
      const outcome = listeners[index]?.(session, event)
      if (!(outcome instanceof Promise)) continue

      return outcome.then(
        (): Promise<void> | undefined =>
          EventDispatch.run(listeners, index + 1, session, event) ?? undefined,
      )
    }

    return null
  }
}
