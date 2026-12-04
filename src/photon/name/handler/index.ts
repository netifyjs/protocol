import { randomUUID } from 'node:crypto'

import { IdleStateEvent } from '@netifyjs/netify'

import { Closed } from '../../../dispatch/event/index.ts'
import { on, when } from '../../../dispatch/route/index.ts'
import type { Session } from '../../../dispatch/session/index.ts'
import type { Applications } from '../../application/index.ts'
import type { CustomAuthenticator } from '../../authentication/authenticator/index.ts'
import { AuthenticationFailure } from '../../authentication/failure/index.ts'
import type { AuthenticationResult } from '../../authentication/result/index.ts'
import {
  CustomAuthenticationResult,
  CustomAuthenticationType,
} from '../../balancing/code/authentication/index.ts'
import { AuthErrorCode, ErrorCode } from '../../balancing/code/error/index.ts'
import {
  ErrorMessage,
  ErrorMessages,
} from '../../balancing/code/message/index.ts'
import { OperationCode } from '../../balancing/code/operation/index.ts'
import type { Credentials } from '../../balancing/entity/credentials/index.ts'
import { Grant } from '../../balancing/entity/grant/index.ts'
import { AuthenticateOnceRequestFormat } from '../../balancing/format/once/request/index.ts'
import { ParameterReader } from '../../balancing/format/reader/index.ts'
import { AuthenticateRequest } from '../../balancing/packet/authenticate/request/index.ts'
import { AuthenticateResponse } from '../../balancing/packet/authenticate/response/index.ts'
import { AuthenticateOnceRequest } from '../../balancing/packet/once/request/index.ts'
import { AuthenticateOnceResponse } from '../../balancing/packet/once/response/index.ts'
import { GetRegionsRequest } from '../../balancing/packet/regions/request/index.ts'
import { GetRegionsResponse } from '../../balancing/packet/regions/response/index.ts'
import type { ReplyAdapter } from '../../balancing/packet/reply/index.ts'
import { Travel } from '../../balancing/travel/index.ts'
import { PhotonDictionary } from '../../binary/dictionary/index.ts'
import { Kind } from '../../binary/kind/index.ts'
import { ParameterTable } from '../../binary/parameters/index.ts'
import { OperationRequest } from '../../binary/request/index.ts'
import { Shape } from '../../binary/shape/index.ts'
import { type PhotonData, PhotonValue } from '../../binary/value/index.ts'
import type { EncryptionData } from '../../crypto/data/index.ts'
import type { OnceGate } from '../../crypto/once/gate/index.ts'
import type { OnceRequest } from '../../crypto/once/request/index.ts'
import type { TokenAuthority } from '../../crypto/token/authority/index.ts'
import { AddressFamily } from '../../family/index.ts'
import { InitRequest } from '../../message/init/request/index.ts'
import { JsonValues } from '../../message/json/values/index.ts'
import { PhotonPeer } from '../../message/peer/index.ts'
import type { Timers } from '../../timers/index.ts'
import type { MasterNode } from '../node/index.ts'
import { NamePeer } from '../peer/index.ts'
import type { RegionDirectory } from '../regions/index.ts'

/**
 * What the handler needs from its Name Server
 */
export type NameServices = {
  /**
   * Every Master by region
   */
  readonly directory: RegionDirectory

  /**
   * Issues the tokens
   */
  readonly authority: TokenAuthority

  /**
   * Decides on authenticate once requests
   */
  readonly once: OnceGate

  /**
   * Checks app ids and versions
   */
  readonly applications: Applications

  /**
   * Runs custom authentication
   */
  readonly authenticator: CustomAuthenticator

  /**
   * Holds the timers that hang up on failed logins
   */
  readonly timers: Timers

  /**
   * Whether logins have to arrive encrypted
   */
  readonly requireSecureConnection: boolean

  /**
   * Shortest wait before a failed login is hung up on in ms
   */
  readonly minDisconnectTime: number

  /**
   * Longest wait before a failed login is hung up on in ms
   */
  readonly maxDisconnectTime: number

  /**
   * Draws a number from 0 up to 1
   */
  readonly random: () => number
}

/**
 * One login the way either authenticate operation asks for it
 */
type Login = {
  /**
   * Operation the client sent
   */
  readonly code: number

  /**
   * How the request came in
   */
  readonly travel: Travel

  /**
   * App id, region, user id and auth values, or null
   */
  readonly credentials: Credentials | null

  /**
   * Bit flags for the token, or null
   */
  readonly flags: number | null

  /**
   * Transport and encryption mode of an authenticate once, or null
   */
  readonly once: OnceRequest | null
}

/**
 * What a player gets once a login is through
 */
type Welcome = {
  /**
   * Final user id
   */
  readonly userId: string

  /**
   * Values kept in the token for the servers
   */
  readonly cookie: Readonly<Record<string, unknown>>

  /**
   * Values the client is shown, or null
   */
  readonly data: Readonly<Record<string, unknown>> | null

  /**
   * Nickname the client is given, or null
   */
  readonly nickname: string | null
}

/**
 * Authenticates clients and sends them on to a Master
 * @class
 */
export class NameHandler {
  /**
   * Regions, tokens and settings of the server
   */
  private readonly services: NameServices

  /**
   * Reads an authenticate once request out of an init request
   */
  private readonly format: AuthenticateOnceRequestFormat

  /**
   * @param services regions, tokens and settings of the server
   */
  public constructor(services: NameServices) {
    this.services = services
    this.format = new AuthenticateOnceRequestFormat()
  }

  /**
   * What a connection remembers
   * @param session the connection
   */
  private static peer(session: Session<NamePeer>): NamePeer {
    session.user ??= new NamePeer()

    return session.user
  }

  /**
   * A failed answer to either authenticate operation
   * @param code operation it answers
   * @param returnCode error code
   * @param message what went wrong in words, or null
   */
  private static failure(
    code: number,
    returnCode: number,
    message: string | null,
  ): ReplyAdapter {
    return code === OperationCode.AUTHENTICATE_ONCE
      ? AuthenticateOnceResponse.failure(returnCode, message)
      : AuthenticateResponse.failure(returnCode, message)
  }

  /**
   * A successful answer to either authenticate operation
   * @param code operation it answers
   * @param grant what the client gets
   */
  private static success(code: number, grant: Grant): ReplyAdapter {
    return code === OperationCode.AUTHENTICATE_ONCE
      ? AuthenticateOnceResponse.success(grant)
      : AuthenticateResponse.success(grant)
  }

  /**
   * A provider's values as the dictionary a client reads, or null
   * @param data values from the provider, or null
   */
  private static dictionary(
    data: Readonly<Record<string, unknown>> | null,
  ): PhotonDictionary | null {
    if (data === null) return null

    const dictionary = PhotonDictionary.of(Shape.string(), Shape.any())
    for (const [name, value] of Object.entries<unknown>(data)) {
      dictionary.set(name, JsonValues.read(value))
    }

    return dictionary
  }

  /**
   * The parameters an init request carries in place of a token, or null
   * @param init how the client introduced itself
   */
  private static parameters(init: InitRequest): ParameterTable | null {
    const token = init.token
    if (token?.kind !== Kind.DICTIONARY) return null

    const dictionary = token.data as PhotonDictionary
    const table = ParameterTable.of()
    for (const [key, value] of dictionary.entries()) {
      if (typeof key !== 'number') return null

      table.set(key, NameHandler.typed(dictionary.value, value))
    }

    return table
  }

  /**
   * A dictionary value with its type
   * @param shape type the dictionary declares
   * @param value what the dictionary holds
   */
  private static typed(shape: Shape, value: PhotonData): PhotonValue {
    return value instanceof PhotonValue ? value : PhotonValue.of(shape, value)
  }

  /**
   * Takes a login with credentials
   * @param session the connection
   * @param packet app id, region and auth values
   */
  @on<AuthenticateRequest>(AuthenticateRequest)
  public authenticate(
    session: Session<NamePeer>,
    packet: AuthenticateRequest,
  ): Promise<void> {
    return this.login(session, {
      /**
       * Answered under the same code
       */
      code: OperationCode.AUTHENTICATE,
      /**
       * Answered the way it came in
       */
      travel: packet.travel,
      /**
       * What the client sent
       */
      credentials: packet.credentials,
      /**
       * Copied into the token
       */
      flags: packet.flags,
      /**
       * No encryption data
       */
      once: null,
    })
  }

  /**
   * Takes a login that also sets up encryption for the next servers
   * @param session the connection
   * @param packet credentials, transport and encryption mode
   */
  @on<AuthenticateOnceRequest>(AuthenticateOnceRequest)
  public once(
    session: Session<NamePeer>,
    packet: AuthenticateOnceRequest,
  ): Promise<void> {
    NameHandler.peer(session).onceUsed = true

    const secured =
      packet.travel.encrypted || PhotonPeer.of(session.channel)?.secure === true

    return this.exclusive(session, packet, packet.travel, secured)
  }

  /**
   * Lists the regions with their Master addresses
   * @param session the connection
   * @param packet nothing that matters
   */
  @on<GetRegionsRequest>(GetRegionsRequest)
  public regions(session: Session<NamePeer>, packet: GetRegionsRequest): void {
    const peer = PhotonPeer.of(session.channel)
    if (peer === null) return

    const family = AddressFamily.of(session.channel)
    const list = this.services.directory.list(
      peer.transport,
      family.ipv6,
      family.bridged,
    )

    session.send(
      GetRegionsResponse.success(list.regions, list.addresses).to(packet),
    )
  }

  /**
   * Runs the authenticate once request an init request carried
   * @param session the connection
   * @param init how the client introduced itself
   */
  @when<InitRequest>(InitRequest)
  public async introduced(
    session: Session<NamePeer>,
    init: InitRequest,
  ): Promise<void> {
    const parameters = NameHandler.parameters(init)
    if (parameters === null) return

    const travel = Travel.reliable(0, true)
    const reader = ParameterReader.request(
      OperationRequest.of(OperationCode.AUTHENTICATE_ONCE, parameters),
    )
    const packet = this.format.read(reader)
    if (reader.fault !== null) {
      session.send(
        AuthenticateOnceResponse.failure(
          ErrorCode.OPERATION_INVALID,
          reader.fault,
        ).via(travel),
      )
      return
    }

    await this.exclusive(session, packet, travel, true)
  }

  /**
   * Drops a connection that went quiet
   * @param session the connection
   * @param event which side went quiet
   */
  @when<IdleStateEvent>(IdleStateEvent)
  public async idle(
    session: Session<NamePeer>,
    event: IdleStateEvent,
  ): Promise<void> {
    if (event.state === 'reader') await session.close()
  }

  /**
   * Forgets a connection that closed
   * @param session the connection
   */
  @when<Closed>(Closed)
  public closed(session: Session<NamePeer>): void {
    const peer = session.user
    if (peer === null) return

    this.services.timers.cancel(peer.hangUp)
    peer.hangUp = null
  }

  /**
   * Checks an authenticate once request and runs its login
   * @param session the connection
   * @param packet credentials, transport and encryption mode
   * @param travel how the request came in
   * @param secured whether the request was encrypted or came over TLS
   */
  private exclusive(
    session: Session<NamePeer>,
    packet: AuthenticateOnceRequest,
    travel: Travel,
    secured: boolean,
  ): Promise<void> {
    const gate = this.services.once
    const refusal = gate.refusal(packet, true) ?? gate.refusal(packet, secured)
    if (refusal !== null) {
      session.send(
        AuthenticateOnceResponse.failure(refusal.code, refusal.message).via(
          travel.reply(),
        ),
      )
      return Promise.resolve()
    }

    return this.login(session, {
      /**
       * Answered under the same code
       */
      code: OperationCode.AUTHENTICATE_ONCE,
      /**
       * Answered the way it came in
       */
      travel,
      /**
       * What the client sent
       */
      credentials: packet.credentials,
      /**
       * Authenticate once has no flags
       */
      flags: null,
      /**
       * Decides the Master address and the encryption data
       */
      once: packet,
    })
  }

  /**
   * Runs a login and reports anything that breaks
   * @param session the connection
   * @param login what the client asked for
   */
  private async login(session: Session<NamePeer>, login: Login): Promise<void> {
    try {
      await this.attempt(session, login)
    } catch (cause) {
      session.send(
        NameHandler.failure(
          this.custom(session, login),
          ErrorCode.INTERNAL_SERVER_ERROR,
          cause instanceof Error ? cause.message : String(cause),
        ).via(login.travel.reply()),
      )
    }
  }

  /**
   * Works through one login
   * @param session the connection
   * @param login what the client asked for
   */
  private async attempt(
    session: Session<NamePeer>,
    login: Login,
  ): Promise<void> {
    const peer = PhotonPeer.of(session.channel)
    if (peer === null || !session.channel.isActive) return

    const reply = login.travel.reply()
    if (
      this.services.requireSecureConnection &&
      !login.travel.encrypted &&
      !peer.secure
    ) {
      session.send(
        NameHandler.failure(
          login.code,
          ErrorCode.SECURE_CONNECTION_REQUIRED,
          ErrorMessage.NAME_SERVER_SECURE_CONNECTION_REQUIRED,
        ).via(reply),
      )
      await session.close()
      return
    }

    const credentials = login.credentials
    const fault = this.services.applications.fault(
      credentials?.applicationId ?? null,
      credentials?.appVersion ?? null,
    )
    if (fault !== null) {
      session.send(
        NameHandler.failure(
          login.code,
          ErrorCode.INVALID_AUTHENTICATION,
          fault,
        ).via(reply),
      )
      return
    }

    const region = credentials?.region ?? ''
    const node = this.services.directory.find(region)
    if (node === null) {
      session.send(
        NameHandler.failure(login.code, ErrorCode.INVALID_REGION, null).via(
          reply,
        ),
      )
      return
    }

    if (this.address(node, peer, login) === null) {
      session.send(this.unsupported(login.code).via(reply))
      return
    }

    if (this.services.authenticator.enabled) {
      await this.verify(session, peer, login)
      return
    }

    session.send(
      this.welcome(login.code, node, peer, login, {
        /**
         * The client's own, or a fresh one
         */
        userId: NameHandler.named(credentials?.userId ?? null),
        /**
         * Nothing to remember
         */
        cookie: {},
        /**
         * Nothing to show
         */
        data: null,
        /**
         * Nothing to call them
         */
        nickname: null,
      }).via(reply),
    )
  }

  /**
   * A user id that's never empty
   * @param userId what's known, or null
   */
  private static named(userId: string | null): string {
    return userId === null || userId === '' ? randomUUID() : userId
  }

  /**
   * Asks the provider about a login and answers with what it said
   * @param session the connection
   * @param peer what's known about the connection
   * @param login what the client asked for
   */
  private async verify(
    session: Session<NamePeer>,
    peer: PhotonPeer,
    login: Login,
  ): Promise<void> {
    const credentials = login.credentials
    const reply = login.travel.reply()
    const code = this.custom(session, login)

    let result: AuthenticationResult
    try {
      result = await this.services.authenticator.authenticate({
        /**
         * Custom unless the client said otherwise
         */
        type:
          credentials?.authentication?.type ?? CustomAuthenticationType.CUSTOM,
        /**
         * Query string from the client
         */
        parameters: credentials?.authentication?.parameters ?? null,
        /**
         * Body from the client
         */
        data: credentials?.authentication?.data ?? null,
        /**
         * App id from the client
         */
        applicationId: credentials?.applicationId ?? null,
        /**
         * Version from the client
         */
        applicationVersion: credentials?.appVersion ?? null,
        /**
         * User id the client asked for
         */
        userId: credentials?.userId ?? null,
      })
    } catch (cause) {
      if (!(cause instanceof AuthenticationFailure)) throw cause

      session.send(
        NameHandler.failure(
          code,
          ErrorCode.CUSTOM_AUTHENTICATION_FAILED,
          cause.message,
        ).via(reply),
      )
      this.hangUp(session)
      return
    }

    if (result.code === CustomAuthenticationResult.DATA) {
      session.send(
        NameHandler.success(
          code,
          Grant.of(
            null,
            null,
            null,
            null,
            null,
            null,
            NameHandler.dictionary(result.data),
          ),
        ).via(reply),
      )
      return
    }

    if (result.code !== CustomAuthenticationResult.OK) {
      session.send(
        NameHandler.failure(
          code,
          ErrorCode.CUSTOM_AUTHENTICATION_FAILED,
          result.message,
        ),
      )
      return
    }

    const region = credentials?.region ?? ''
    const node = this.services.directory.find(region)
    if (node === null) {
      session.send(
        NameHandler.failure(
          code,
          ErrorCode.INVALID_REGION,
          ErrorMessages.format(
            ErrorMessage.NO_CONNECTIONS_ALLOWED_ON_REGION,
            region,
          ),
        ).via(reply),
      )
      return
    }

    if (this.address(node, peer, login) === null) {
      session.send(this.unsupported(code).via(reply))
      return
    }

    session.send(
      this.welcome(code, node, peer, login, {
        /**
         * The provider's, the client's, or a fresh one
         */
        userId: NameHandler.named(
          result.userId === null || result.userId === ''
            ? (credentials?.userId ?? null)
            : result.userId,
        ),
        /**
         * What the provider wants remembered
         */
        cookie: result.cookie ?? {},
        /**
         * What the provider wants shown
         */
        data: result.data,
        /**
         * What the provider calls them
         */
        nickname: result.nickname,
      }).via(reply),
    )
  }

  /**
   * Operation code custom authentication answers under
   * @param session the connection
   * @param login what the client asked for
   */
  private custom(session: Session<NamePeer>, login: Login): number {
    if (!this.services.authenticator.enabled) return login.code

    return NameHandler.peer(session).onceUsed
      ? OperationCode.AUTHENTICATE_ONCE
      : OperationCode.AUTHENTICATE
  }

  /**
   * The Master address for a login, or null
   * @param node the Master
   * @param peer what's known about the connection
   * @param login what the client asked for
   */
  private address(
    node: MasterNode,
    peer: PhotonPeer,
    login: Login,
  ): string | null {
    const family = AddressFamily.of(peer.channel)

    return node.endpoint(
      login.once?.expectedProtocol ?? peer.transport,
      family.ipv6,
      family.bridged,
    )
  }

  /**
   * The answer for a transport the Master can't be reached on
   * @param code operation it answers
   */
  private unsupported(code: number): ReplyAdapter {
    return NameHandler.failure(
      code,
      AuthErrorCode.PROTOCOL_NOT_SUPPORTED,
      ErrorMessage.PROTOCOL_NOT_SUPPORTED,
    )
  }

  /**
   * The answer that sends a player on to a Master
   * @param code operation it answers
   * @param node the Master
   * @param peer what's known about the connection
   * @param login what the client asked for
   * @param welcome user id and what the provider returned
   */
  private welcome(
    code: number,
    node: MasterNode,
    peer: PhotonPeer,
    login: Login,
    welcome: Welcome,
  ): ReplyAdapter {
    const credentials = login.credentials
    const encryption: EncryptionData | null =
      login.once === null ? null : this.services.once.encryption(login.once)
    const application = credentials?.applicationId ?? null
    const version = credentials?.appVersion ?? null

    const authority = this.services.authority
    const token = authority.issue({
      /**
       * Who the token is for
       */
      userId: welcome.userId,
      /**
       * What the provider wants remembered
       */
      authCookie: welcome.cookie,
      /**
       * Bit flags the servers pass along
       */
      flags: login.flags ?? 0,
      /**
       * Custom unless the client said otherwise
       */
      customAuthProvider:
        credentials?.authentication?.type ?? CustomAuthenticationType.CUSTOM,
      ...(application === null ? {} : { applicationId: application }),
      ...(version === null ? {} : { applicationVersion: version }),
      ...(encryption === null ? {} : { encryptionData: encryption }),
    })

    return NameHandler.success(
      code,
      Grant.of(
        this.address(node, peer, login),
        PhotonValue.string(authority.seal(token, false)),
        welcome.userId,
        welcome.nickname,
        encryption,
        node.cluster,
        NameHandler.dictionary(welcome.data),
      ),
    )
  }

  /**
   * Hangs up on a connection after a random wait
   * @param session the connection
   */
  private hangUp(session: Session<NamePeer>): void {
    const peer = NameHandler.peer(session)
    const least = this.services.minDisconnectTime
    const most = this.services.maxDisconnectTime
    const delay = least + Math.floor(this.services.random() * (most - least))

    this.services.timers.cancel(peer.hangUp)
    peer.hangUp = this.services.timers.after(delay, (): void => {
      peer.hangUp = null
      void session.close()
    })
  }
}
