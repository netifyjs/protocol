import { AttributeKey, IdleStateEvent, type Channel } from '@netifyjs/netify'

import { Closed } from '../../../../dispatch/event/index.ts'
import { on, when } from '../../../../dispatch/route/index.ts'
import type { Session } from '../../../../dispatch/session/index.ts'
import { LoginAttempt } from '../../login/attempt/index.ts'
import { RandomKey } from '../../packet/key/reply/index.ts'
import { RandomKeyRequest } from '../../packet/key/request/index.ts'
import { LoginAccepted } from '../../packet/login/accepted/index.ts'
import { LoginRefused } from '../../packet/login/refused/index.ts'
import { LoginRequest } from '../../packet/login/request/index.ts'
import { LoggedOut } from '../../packet/logout/notice/index.ts'
import { LogoutRequest } from '../../packet/logout/request/index.ts'
import { RoundTripReply } from '../../packet/ping/reply/index.ts'
import { RoundTripRequest } from '../../packet/ping/request/index.ts'
import type { User } from '../../user/index.ts'
import { Zone } from '../../zone/index.ts'
import type { Zones } from '../../zones/index.ts'

/**
 * Getting in and out of a zone
 * @class
 */
export class LoginHandler {
  /**
   * Where each connection keeps its random key
   */
  private static readonly key: AttributeKey<string> = new AttributeKey<string>(
    'netify:protocol:smartfox:key',
  )

  /**
   * Every zone a client can log into
   */
  private readonly zones: Zones

  /**
   * @param zones every zone a client can log into
   */
  public constructor(zones: Zones) {
    this.zones = zones
  }

  /**
   * The random key a connection was given, or null
   * @param channel the connection
   */
  public static keyOf(channel: Channel): string | null {
    return channel.attributes.get<string>(LoginHandler.key)
  }

  /**
   * Gives a connection the random key it had on another shard
   * @param channel the connection
   * @param key what the client hashes its password with
   */
  public static remember(channel: Channel, key: string): void {
    channel.attributes.set<string>(LoginHandler.key, key)
  }

  /**
   * Hands out the key a client hashes its password with
   * @param session the connection
   */
  @on<RandomKeyRequest>(RandomKeyRequest)
  public secret(session: Session<User>): void {
    const key = crypto.randomUUID()

    LoginHandler.remember(session.channel, key)
    session.send(RandomKey.of(key))
  }

  /**
   * Checks a login and lets the user into the zone
   * @param session the connection
   * @param packet zone, name and password
   */
  @on<LoginRequest>(LoginRequest)
  public async login(
    session: Session<User>,
    packet: LoginRequest,
  ): Promise<void> {
    const zone = this.zones.find(packet.zone)
    if (zone === null) {
      session.send(LoginRefused.of(this.zones.zoneMissing))
      return
    }

    if (session.user === null && this.zones.forward(session.channel, packet)) {
      return
    }

    const attempt = LoginAttempt.of(
      packet.zone,
      packet.name,
      packet.password,
      LoginHandler.keyOf(session.channel),
      session.channel.remoteAddress,
    )

    const reason = await this.refusal(session, zone, attempt)
    if (reason !== null) {
      session.send(LoginRefused.of(reason))
      return
    }

    const user = session.user
    if (user === null) return

    session.send(LoginAccepted.of(user.id, user.name, user.moderator))
    await zone.buddies.open(user)
  }

  /**
   * Logs the user out but keeps the connection
   * @param session the connection
   */
  @on<LogoutRequest>(LogoutRequest)
  public logout(session: Session<User>): void {
    Zone.holding(session)?.drop(session)
    session.send(LoggedOut.of())
  }

  /**
   * Answers a ping
   * @param session the connection
   * @param packet the ping
   */
  @on<RoundTripRequest>(RoundTripRequest)
  public ping(session: Session<User>, packet: RoundTripRequest): void {
    session.send(RoundTripReply.of(packet.room))
  }

  /**
   * Cleans up after a connection that went away
   * @param session the connection
   */
  @when<Closed>(Closed)
  public closed(session: Session<User>): void {
    Zone.holding(session)?.drop(session)
  }

  /**
   * Hangs up on a connection that went quiet
   * @param session the connection
   */
  @when<IdleStateEvent>(IdleStateEvent)
  public async idle(session: Session<User>): Promise<void> {
    await session.close()
  }

  /**
   * Logs the connection in, or says why it can't
   * @param session the connection
   * @param zone where the client wants in
   * @param attempt what the client sent
   */
  private async refusal(
    session: Session<User>,
    zone: Zone,
    attempt: LoginAttempt,
  ): Promise<string | null> {
    if (session.user !== null) return zone.messages.alreadyLoggedIn

    const banned = await zone.bans.has(attempt.name, attempt.address)
    if (banned === 'unreachable') return zone.messages.unavailable
    if (banned) return zone.messages.banned

    const verdict = await zone.authenticator(attempt)

    return (
      verdict.reason ?? zone.login(session, verdict.name, verdict.moderator)
    )
  }
}
