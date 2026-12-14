import { ReconnectingClient, type HandlerContext } from '@netifyjs/netify'

import type { Landing } from '../../../handoff/landing/index.ts'
import { Arrive, Move } from '../../../handoff/packets/index.ts'
import { Handoff } from '../../../handoff/terms/index.ts'
import { Closed, Moved, Opened } from '../../event/index.ts'
import type { Session } from '../../session/client/index.ts'
import { EventDispatch } from '../events/index.ts'
import type { RouteTable } from '../routes/index.ts'

/**
 * Coordinates cross-shard redirects, move tokens and arrival claims
 * @class
 */
export class HandoffHandler {
  /**
   * Pattern matching permitted characters in a shard redirect hostname
   */
  private static readonly validMoveHost: RegExp = /^[A-Za-z0-9.:\-[\]]+$/

  /**
   * Route table checked for Move listeners
   */
  private readonly routes: RouteTable

  /**
   * Event dispatcher emitting lifecycle events and holding async claims
   */
  private readonly events: EventDispatch

  /**
   * @param routes route table holding registered event listeners
   * @param events lifecycle event and async hold coordinator
   */
  public constructor(routes: RouteTable, events: EventDispatch) {
    this.routes = routes
    this.events = events
  }

  /**
   * Fires Opened, or hands in a move token and fires Moved
   * @param context the connection
   * @param session the connection that just came up
   */
  public open(context: HandlerContext, session: Session): void {
    const token = HandoffHandler.pending(session)
    if (token === null) {
      this.events.emit(context, session, Opened.now())
      return
    }

    session.send(Arrive.of({ token }))
    this.events.emit(context, session, Moved.now())
  }

  /**
   * Follows the server to another shard, carrying the token along
   * @param context the connection
   * @param session the connection being left
   * @param move where to go
   */
  public follow(context: HandlerContext, session: Session, move: Move): void {
    const handoff = session.handoff
    if (handoff?.role !== 'client') {
      EventDispatch.hangUp(context, session, new Error('Move is unexpected'))
      return
    }

    if (!Number.isInteger(move.port) || move.port < 1 || move.port > 65535) {
      EventDispatch.hangUp(context, session, new Error('Move port is invalid'))
      return
    }

    const explicitHost =
      move.host.length > 0 ? HandoffHandler.normaliseHost(move.host) : ''
    if (explicitHost === null) {
      EventDispatch.hangUp(context, session, new Error('Move host is invalid'))
      return
    }

    const client = ReconnectingClient.of(session.channel)
    if (client === null) {
      session.leave()
      if (this.routes.hasEvent(Move)) {
        this.events.emit(context, session, move)
        return
      }

      EventDispatch.hangUp(
        context,
        session,
        new Error('Move needs a reconnecting client'),
      )
      return
    }

    const currentRaw = 'hostname' in client.target ? client.target.hostname : ''
    const currentHost =
      currentRaw.length > 0 ? HandoffHandler.normaliseHost(currentRaw) : null
    const hostname = explicitHost.length > 0 ? explicitHost : currentHost
    if (hostname === null || hostname.length === 0) {
      EventDispatch.hangUp(context, session, new Error('Move needs a host'))
      return
    }

    if (
      explicitHost.length > 0 &&
      !handoff.allowCrossHostMove &&
      (currentHost === null || explicitHost !== currentHost)
    ) {
      EventDispatch.hangUp(context, session, new Error('Move host is refused'))
      return
    }

    session.leave()
    if (this.routes.hasEvent(Move)) this.events.emit(context, session, move)

    client.attributes.set<string>(Handoff.token, move.token)
    client.redirect({
      /**
       * Target shard hostname
       */
      hostname,
      /**
       * Target shard port
       */
      port: move.port,
    })
  }

  /**
   * Picks up a player who handed in a move token
   * @param context the connection
   * @param session the player's new connection
   * @param packet their token
   */
  public land<U>(
    context: HandlerContext,
    session: Session<U>,
    packet: Arrive,
  ): void {
    const handoff = session.handoff
    if (handoff === null || session.user !== null || session.arriving) {
      EventDispatch.hangUp(context, session, new Error('Arrival is unexpected'))
      return
    }

    const source =
      session.peer?.address.hostname ??
      session.address?.hostname ??
      context.channel.remoteAddress
    const allowed = handoff.allow(source)
    if (allowed === false) {
      EventDispatch.hangUp(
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
    this.events.hold(context, work, session)
  }

  /**
   * Awaits an async arrival rate limit check before claiming the player
   * @param context the connection
   * @param session the player's new connection
   * @param handoff how players move between shards
   * @param token from their old shard
   * @param allowed pending rate limit decision
   */
  private async checkAndLand<U>(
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
        if (session.markClosed()) {
          this.events.emit(context, session, Closed.now())
        }

        return
      }

      EventDispatch.hangUp(
        context,
        session,
        new Error('Arrival failed', { cause }),
      )
      return
    }

    if (!ok) {
      session.finishArrival()
      if (!session.active) {
        if (session.markClosed()) {
          this.events.emit(context, session, Closed.now())
        }

        return
      }

      EventDispatch.hangUp(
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
  private async landed<U>(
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
        if (session.markClosed()) {
          this.events.emit(context, session, Closed.now())
        }

        return
      }

      EventDispatch.hangUp(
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

      if (session.markClosed()) {
        this.events.emit(context, session, Closed.now())
      }

      return
    }

    if (session.user !== null) return

    if (landing.arrived) {
      session.user = landing.state as U
      this.events.emit(context, session, Moved.now())
      return
    }

    if (landing.move === null) {
      EventDispatch.hangUp(context, session, new Error('Player is lost'))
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
   * Validates and canonicalises a redirect hostname without IPv6 brackets, or null
   * @param host candidate hostname or IP literal
   */
  private static normaliseHost(host: string): string | null {
    if (host.length === 0 || host.length > 253) return null
    if (!HandoffHandler.validMoveHost.test(host)) return null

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
}
