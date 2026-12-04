import { IdleStateEvent } from '@netifyjs/netify'

import { Closed } from '../../../../dispatch/event/index.ts'
import { on, when } from '../../../../dispatch/route/index.ts'
import type { Session } from '../../../../dispatch/session/index.ts'
import { BlueBox } from '../../bluebox/gateway/index.ts'
import type { Member } from '../../member/index.ts'
import { ManualDisconnectionRequest } from '../../packet/disconnect/request/index.ts'
import { ErrorCode } from '../../packet/error/codes/index.ts'
import { SfsError } from '../../packet/error/index.ts'
import { ClientDisconnectionEvent } from '../../packet/event/disconnection/index.ts'
import { ReconnectionFailureEvent } from '../../packet/event/reconnection/index.ts'
import { HandshakeRequest } from '../../packet/handshake/request/index.ts'
import { HandshakeResponse } from '../../packet/handshake/response/index.ts'
import { LoginRequest } from '../../packet/login/request/index.ts'
import { LoginResponse } from '../../packet/login/response/index.ts'
import { LogoutRequest } from '../../packet/logout/request/index.ts'
import { PingPongRequest } from '../../packet/ping/request/index.ts'
import { PingPongResponse } from '../../packet/ping/response/index.ts'
import type { Zones } from '../../zones/index.ts'

/**
 * Connecting, logging in and out, and going away
 * @class
 */
export class SessionHandler {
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
   * Whether one dotted version is older than another
   * @param version the version a client reported
   * @param minimum the oldest version let in
   */
  private static older(version: string, minimum: string): boolean {
    const have = version.split('.').map(Number)
    const need = minimum.split('.').map(Number)

    for (let index = 0; index < need.length; index++) {
      const left = have[index] ?? 0
      const right = need[index] ?? 0
      if (left !== right) return !(left > right)
    }

    return false
  }

  /**
   * Gives a new connection its token, or a returning user their session
   * @param session the connection
   * @param packet API version and maybe an old token
   */
  @on<HandshakeRequest>(HandshakeRequest)
  public async handshake(
    session: Session<Member>,
    packet: HandshakeRequest,
  ): Promise<void> {
    const minimum = this.zones.minApiVersion
    if (minimum !== null && SessionHandler.older(packet.api, minimum)) {
      session.send(
        HandshakeResponse.failure(
          SfsError.of(ErrorCode.HANDSHAKE_API_OBSOLETE, [packet.api, minimum]),
        ),
      )
      await session.close()
      return
    }

    const old = packet.reconnectionToken
    const member = old === null ? null : this.zones.thaw(old)
    if (old !== null && member === null) {
      if (await this.zones.recover(session.channel, old, packet)) return

      session.send(ReconnectionFailureEvent.of())
      await session.close()
      return
    }

    const token = this.zones.issue(session.channel)
    session.send(
      HandshakeResponse.success(
        token,
        this.zones.protocol.compressionThreshold,
        this.zones.protocol.maxMessageSize,
      ),
    )
    if (member === null) return

    session.user = member
    member.heard = session.channel.bytesRead
    member.heardAt = Date.now()
    member.resume(session.channel, token)
    this.zones.zoneOf(member).rejoin(member)
  }

  /**
   * Checks a login and lets the user into their zone
   * @param session the connection
   * @param packet zone, name and password
   */
  @on<LoginRequest>(LoginRequest)
  public async login(
    session: Session<Member>,
    packet: LoginRequest,
  ): Promise<void> {
    const token = this.zones.tokenOf(session.channel)
    if (token === null) return

    const zone = this.zones.find(packet.zone)
    if (zone === null) {
      session.send(
        LoginResponse.failure(
          SfsError.of(ErrorCode.LOGIN_BAD_ZONENAME, [packet.zone]),
        ),
      )
      return
    }

    if (session.user === null && this.zones.forward(session.channel, packet)) {
      return
    }

    await zone.login(session, token, packet)
  }

  /**
   * Takes a user out of their zone and keeps the connection
   * @param session the connection
   */
  @on<LogoutRequest>(LogoutRequest)
  public logout(session: Session<Member>): void {
    const member = session.user
    if (member === null) return

    this.zones.zoneOf(member).logout(session, member)
  }

  /**
   * Answers a lag probe
   * @param session the connection
   */
  @on<PingPongRequest>(PingPongRequest)
  public ping(session: Session<Member>): void {
    if (session.user !== null) session.send(PingPongResponse.of())
  }

  /**
   * Marks a user as leaving on purpose and drops a tunnelled one
   * @param session the connection
   */
  @on<ManualDisconnectionRequest>(ManualDisconnectionRequest)
  public async goodbye(session: Session<Member>): Promise<void> {
    if (session.user !== null) session.user.manual = true

    if (BlueBox.carries(session.channel)) await session.close()
  }

  /**
   * Cuts off a connection that went quiet
   * @param session the connection
   */
  @when<IdleStateEvent>(IdleStateEvent)
  public async idle(session: Session<Member>): Promise<void> {
    const member = session.user
    if (member !== null) {
      this.zones
        .zoneOf(member)
        .disconnect(member, ClientDisconnectionEvent.idle())
      return
    }

    session.send(ClientDisconnectionEvent.idle())
    await session.close()
  }

  /**
   * Cleans up after a connection that closed
   * @param session the connection
   */
  @when<Closed>(Closed)
  public closed(session: Session<Member>): void {
    this.zones.revoke(session.channel)

    const member = session.user
    if (member?.channel !== session.channel) return

    session.user = null
    this.zones
      .zoneOf(member)
      .lose(member, this.zones.resumable(session.channel))
  }
}
