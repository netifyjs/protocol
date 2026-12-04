import { randomUUID } from 'node:crypto'

import { IdleStateEvent } from '@netifyjs/netify'

import { Closed } from '../../../dispatch/event/index.ts'
import { on, when } from '../../../dispatch/route/index.ts'
import type { Session } from '../../../dispatch/session/index.ts'
import type { Applications } from '../../application/index.ts'
import type { CustomAuthenticator } from '../../authentication/authenticator/index.ts'
import { AuthenticationFailure } from '../../authentication/failure/index.ts'
import { TokenGate } from '../../authentication/gate/index.ts'
import type { AuthenticationAttempt } from '../../authentication/provider/index.ts'
import type { AuthenticationResult } from '../../authentication/result/index.ts'
import {
  CustomAuthenticationResult,
  CustomAuthenticationType,
} from '../../balancing/code/authentication/index.ts'
import { ErrorCode } from '../../balancing/code/error/index.ts'
import { JoinMode } from '../../balancing/code/join/index.ts'
import { LobbyType } from '../../balancing/code/lobby/index.ts'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import { OperationCode } from '../../balancing/code/operation/index.ts'
import { RoomOptionFlag } from '../../balancing/code/room/index.ts'
import type { Lobby } from '../../balancing/entity/lobby/index.ts'
import type { RoomOptions } from '../../balancing/entity/options/index.ts'
import { Grant } from '../../balancing/entity/grant/index.ts'
import { GrantFormat } from '../../balancing/format/shared/grant/index.ts'
import { ParameterWriter } from '../../balancing/format/writer/index.ts'
import type { Packet } from '../../balancing/packet/adapter/index.ts'
import { AuthenticateRequest } from '../../balancing/packet/authenticate/request/index.ts'
import { AuthenticateResponse } from '../../balancing/packet/authenticate/response/index.ts'
import { FindFriendsRequest } from '../../balancing/packet/friends/request/index.ts'
import { FindFriendsResponse } from '../../balancing/packet/friends/response/index.ts'
import { CreateGameRequest } from '../../balancing/packet/game/create/request/index.ts'
import { CreateGameResponse } from '../../balancing/packet/game/create/response/index.ts'
import { JoinGameRequest } from '../../balancing/packet/game/join/request/index.ts'
import { JoinGameResponse } from '../../balancing/packet/game/join/response/index.ts'
import { GetGameListRequest } from '../../balancing/packet/game/list/request/index.ts'
import { GetGameListResponse } from '../../balancing/packet/game/list/response/index.ts'
import { JoinRandomGameRequest } from '../../balancing/packet/game/random/request/index.ts'
import { JoinRandomGameResponse } from '../../balancing/packet/game/random/response/index.ts'
import { JoinLobbyRequest } from '../../balancing/packet/lobby/join/request/index.ts'
import { JoinLobbyResponse } from '../../balancing/packet/lobby/join/response/index.ts'
import { LeaveLobbyRequest } from '../../balancing/packet/lobby/leave/request/index.ts'
import { LeaveLobbyResponse } from '../../balancing/packet/lobby/leave/response/index.ts'
import { GetLobbyStatsRequest } from '../../balancing/packet/lobby/stats/request/index.ts'
import type { ReplyAdapter } from '../../balancing/packet/reply/index.ts'
import { WebRpcRequest } from '../../balancing/packet/rpc/request/index.ts'
import { WebRpcResponse } from '../../balancing/packet/rpc/response/index.ts'
import { ServerSettingsRequest } from '../../balancing/packet/settings/request/index.ts'
import { UnknownResponse } from '../../balancing/packet/unknown/index.ts'
import { PhotonDictionary } from '../../binary/dictionary/index.ts'
import type { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { Kind } from '../../binary/kind/index.ts'
import { OperationResponse } from '../../binary/response/index.ts'
import { Shape } from '../../binary/shape/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import type { TokenAuthority } from '../../crypto/token/authority/index.ts'
import type { AuthToken } from '../../crypto/token/record/index.ts'
import { Envelope } from '../../envelope/index.ts'
import { AddressFamily } from '../../family/index.ts'
import { InitRequest } from '../../message/init/request/index.ts'
import { JsonValues } from '../../message/json/values/index.ts'
import { OnceAnswer } from '../../message/once/index.ts'
import { PhotonPeer } from '../../message/peer/index.ts'
import { WebRpcRelay } from '../../rpc/relay/index.ts'
import type { MasterApplication } from '../application/index.ts'
import { MasterFault } from '../fault/index.ts'
import type { AppLobby, Placement, Seat } from '../lobby/index.ts'
import { MasterPeer, PeerStage } from '../peer/index.ts'
import { WellKnownProperties } from '../wellknown/index.ts'

/**
 * What the handler needs from its Master
 */
export type MasterServices = {
  /**
   * Lobbies, games, statistics and settings
   */
  readonly application: MasterApplication

  /**
   * Checks the tokens clients bring
   */
  readonly gate: TokenGate

  /**
   * Issues tokens for logins without one, or null
   */
  readonly authority: TokenAuthority | null

  /**
   * Runs custom authentication
   */
  readonly authenticator: CustomAuthenticator

  /**
   * Checks app ids and versions of logins without a token
   */
  readonly applications: Applications
}

/**
 * Serves every operation a client sends to a Master
 * @class
 */
export class MasterHandler {
  /**
   * Lobbies, tokens and settings of the server
   */
  private readonly services: MasterServices

  /**
   * Writes the parameters of an authenticate response
   */
  private readonly grants: GrantFormat

  /**
   * @param services lobbies, tokens and settings of the server
   */
  public constructor(services: MasterServices) {
    this.services = services
    this.grants = new GrantFormat()
  }

  /**
   * A user id that's never blank
   * @param userId what's known, or null
   */
  private static named(userId: string | null): string {
    return userId === null || userId.trim() === '' ? randomUUID() : userId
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
   * The refusal for a lobby type no lobby has
   * @param type what the client sent
   */
  private static lobbyType(type: number): MasterFault {
    return MasterFault.invalid(
      `${ErrorMessage.INVALID_LOBBY_TYPE} ${String(type)}`,
    )
  }

  /**
   * Whether a create or join asks for its user id to be checked
   * @param options the room options block, or null
   */
  private static checksUser(options: RoomOptions | null): boolean {
    if (options === null) return false

    return (
      options.checkUserOnJoin === true ||
      (options.roomFlags & RoomOptionFlag.CHECK_USER_ON_JOIN) !== 0
    )
  }

  /**
   * Sets a connection up once its init request is through
   * @param session the connection
   */
  @when<InitRequest>(InitRequest)
  public async opened(session: Session<MasterPeer>): Promise<void> {
    const photon = PhotonPeer.of(session.channel)
    if (photon === null) return

    const application = this.services.application
    const family = AddressFamily.of(session.channel)
    const peer = new MasterPeer(
      session,
      photon.transport,
      family.ipv6,
      family.bridged,
    )

    session.user = peer
    application.stats.connected(peer)

    const token = TokenGate.admitted(session.channel)
    if (token !== null) {
      await this.admit(peer, photon, token)
      return
    }

    peer.noAuth = application.timers.after(
      application.settings.disconnectIfNoAuthInterval,
      (): void => {
        peer.noAuth = null
        void session.close()
      },
    )
  }

  /**
   * Logs a client in
   * @param session the connection
   * @param packet token or credentials
   */
  @on<AuthenticateRequest>(AuthenticateRequest)
  public async authenticate(
    session: Session<MasterPeer>,
    packet: AuthenticateRequest,
  ): Promise<void> {
    const peer = session.user
    if (peer === null) return

    this.services.application.timers.cancel(peer.noAuth)
    peer.noAuth = null

    try {
      await this.login(peer, packet)
    } catch (cause) {
      if (peer.stage === PeerStage.AUTHENTICATING) {
        peer.stage = PeerStage.INITIAL
      }

      const fault = MasterFault.from(cause)
      peer.send(
        AuthenticateResponse.failure(fault.code, fault.message).to(packet),
      )
    }
  }

  /**
   * Lets a client into a lobby
   * @param session the connection
   * @param packet lobby, game count and filter
   */
  @on<JoinLobbyRequest>(JoinLobbyRequest)
  public joinLobby(
    session: Session<MasterPeer>,
    packet: JoinLobbyRequest,
  ): void {
    this.answer(
      session,
      packet,
      OperationCode.JOIN_LOBBY,
      (peer: MasterPeer): ReplyAdapter | null => {
        const application = this.services.application
        const type = packet.lobby?.type ?? LobbyType.DEFAULT
        if (type > LobbyType.ASYNC_RANDOM) throw MasterHandler.lobbyType(type)

        application.leave(peer)

        const lobby = application.lobbies.resolve(
          packet.lobby?.name ?? null,
          type,
        )
        const list = lobby.join(
          peer,
          packet.gameListCount ?? 0,
          peer.properties(packet.gameProperties),
        )

        peer.lobby = lobby
        peer.send(JoinLobbyResponse.success().to(packet))
        if (list !== null) peer.send(list)

        return null
      },
    )
  }

  /**
   * Lets a client out of its lobby
   * @param session the connection
   * @param packet nothing that matters
   */
  @on<LeaveLobbyRequest>(LeaveLobbyRequest)
  public leaveLobby(
    session: Session<MasterPeer>,
    packet: LeaveLobbyRequest,
  ): void {
    this.answer(
      session,
      packet,
      OperationCode.LEAVE_LOBBY,
      (peer: MasterPeer): ReplyAdapter | null => {
        if (peer.lobby === null) return LeaveLobbyResponse.notJoined()

        this.services.application.leave(peer)
        return LeaveLobbyResponse.success()
      },
    )
  }

  /**
   * Creates a game and sends the creator to its Game Server
   * @param session the connection
   * @param packet name, lobby, properties and reserved users
   */
  @on<CreateGameRequest>(CreateGameRequest)
  public create(session: Session<MasterPeer>, packet: CreateGameRequest): void {
    this.answer(
      session,
      packet,
      OperationCode.CREATE_GAME,
      (peer: MasterPeer): ReplyAdapter | null => {
        const placement = this.placement(
          peer,
          packet.roomName,
          peer.properties(packet.options?.gameProperties ?? null),
          packet.expectedUsers,
        )
        const type = packet.lobby?.type ?? LobbyType.DEFAULT
        if (type > LobbyType.ASYNC_RANDOM) throw MasterHandler.lobbyType(type)

        const lobby = this.lobby(peer, packet.lobby)
        return this.queued(
          peer,
          OperationCode.CREATE_GAME,
          (): ReplyAdapter => {
            const seat = lobby.create(peer, placement)

            return CreateGameResponse.master(seat.address, seat.game)
          },
        )
      },
    )
  }

  /**
   * Sends a client to the Game Server of a game it names
   * @param session the connection
   * @param packet name, join mode, lobby and reserved users
   */
  @on<JoinGameRequest>(JoinGameRequest)
  public join(session: Session<MasterPeer>, packet: JoinGameRequest): void {
    this.answer(
      session,
      packet,
      OperationCode.JOIN_GAME,
      (peer: MasterPeer): ReplyAdapter | null => {
        const placement = this.placement(
          peer,
          packet.roomName,
          peer.properties(packet.options?.gameProperties ?? null),
          packet.expectedUsers,
        )

        const application = this.services.application
        const known = application.find(packet.roomName)
        const plain =
          packet.joinMode === JoinMode.DEFAULT &&
          !application.settings.allowAsyncJoin
        if (known === null && plain) {
          throw MasterFault.of(
            ErrorCode.GAME_DOES_NOT_EXIST,
            ErrorMessage.GAME_ID_DOES_NOT_EXIST,
          )
        }

        const lobby = known?.lobby ?? this.lobby(peer, packet.lobby)
        return this.queued(
          peer,
          OperationCode.JOIN_GAME,
          (): ReplyAdapter | null => {
            const seat = lobby.enter(peer, packet, {
              ...placement,
              /**
               * Decides between joining, creating and rejoining
               */
              mode: packet.joinMode,
              /**
               * Asked for by flag or by the old parameter
               */
              checkUser: MasterHandler.checksUser(packet.options),
            })

            return seat === null
              ? null
              : JoinGameResponse.master(seat.address, null, null, 0)
          },
        )
      },
    )
  }

  /**
   * Sends a client to a game that fits, or creates one if asked to
   * @param session the connection
   * @param packet filters, mode, lobby and reserved users
   */
  @on<JoinRandomGameRequest>(JoinRandomGameRequest)
  public random(
    session: Session<MasterPeer>,
    packet: JoinRandomGameRequest,
  ): void {
    const code = OperationCode.JOIN_RANDOM_GAME

    this.answer(
      session,
      packet,
      code,
      (peer: MasterPeer): ReplyAdapter | null => {
        const word = this.forbidden(packet.sqlFilter, false)
        if (word !== null) throw word

        const lobby = this.lobby(peer, packet.lobby)
        return this.queued(peer, code, (): ReplyAdapter => {
          const seat =
            lobby.random(peer, {
              /**
               * Properties a game must have
               */
              filter: peer.filter(packet.gameProperties),
              /**
               * Where the walk through the games starts
               */
              mode: packet.matchmakingMode,
              /**
               * Filters of a SQL lobby
               */
              sql: packet.sqlFilter,
              /**
               * Checked by games that check user ids
               */
              users: packet.expectedUsers,
            }) ?? this.fallback(peer, packet)

          return JoinRandomGameResponse.success(seat.address, seat.game, 0)
        })
      },
    )
  }

  /**
   * Lists the games of a SQL lobby that pass a filter
   * @param session the connection
   * @param packet lobby and filter
   */
  @on<GetGameListRequest>(GetGameListRequest)
  public list(session: Session<MasterPeer>, packet: GetGameListRequest): void {
    this.answer(
      session,
      packet,
      OperationCode.GET_GAME_LIST,
      (): ReplyAdapter | null => {
        const word = this.forbidden(packet.sqlFilter, true)
        if (word !== null) throw word

        const type = packet.lobby?.type ?? LobbyType.DEFAULT
        if (type !== LobbyType.SQL) throw MasterHandler.lobbyType(type)

        const name = packet.lobby?.name ?? ''
        if (name === '') throw MasterFault.invalid("Invalid lobby name: ''")

        const lobby = this.services.application.lobbies.resolve(name, type)
        return GetGameListResponse.success(lobby.query(packet.sqlFilter ?? ''))
      },
    )
  }

  /**
   * Tells a client which friends are online and where
   * @param session the connection
   * @param packet user ids and option bits
   */
  @on<FindFriendsRequest>(FindFriendsRequest)
  public friends(
    session: Session<MasterPeer>,
    packet: FindFriendsRequest,
  ): void {
    this.answer(
      session,
      packet,
      OperationCode.FIND_FRIENDS,
      (): ReplyAdapter | null => {
        const found = this.services.application.players.find(
          packet.userIds,
          packet.options ?? 0,
        )

        return FindFriendsResponse.success(found.online, found.rooms)
      },
    )
  }

  /**
   * Tells a client how full lobbies are
   * @param session the connection
   * @param packet lobbies the client asks about
   */
  @on<GetLobbyStatsRequest>(GetLobbyStatsRequest)
  public lobbyStats(
    session: Session<MasterPeer>,
    packet: GetLobbyStatsRequest,
  ): void {
    this.answer(
      session,
      packet,
      OperationCode.GET_LOBBY_STATS,
      (): ReplyAdapter | null =>
        this.services.application.lobbyStats.answer(packet),
    )
  }

  /**
   * Switches lobby statistics on or off for a client
   * @param session the connection
   * @param packet the switch
   */
  @on<ServerSettingsRequest>(ServerSettingsRequest)
  public settings(
    session: Session<MasterPeer>,
    packet: ServerSettingsRequest,
  ): void {
    const peer = session.user
    if (peer === null || packet.lobbyStats === null) return

    this.watch(peer, packet.lobbyStats)
  }

  /**
   * Runs a WebRPC call
   * @param session the connection
   * @param packet path and parameters of the call
   */
  @on<WebRpcRequest>(WebRpcRequest)
  public async rpc(
    session: Session<MasterPeer>,
    packet: WebRpcRequest,
  ): Promise<void> {
    const peer = session.user
    if (peer === null) return

    try {
      peer.send((await this.call(peer, packet)).to(packet))
    } catch (cause) {
      const fault = MasterFault.from(cause)

      peer.send(WebRpcResponse.failure(fault.code, fault.message).to(packet))
    }
  }

  /**
   * Drops a connection that went quiet
   * @param session the connection
   * @param event which side went quiet
   */
  @when<IdleStateEvent>(IdleStateEvent)
  public async idle(
    session: Session<MasterPeer>,
    event: IdleStateEvent,
  ): Promise<void> {
    if (event.state === 'reader') await session.close()
  }

  /**
   * Forgets a connection that closed
   * @param session the connection
   */
  @when<Closed>(Closed)
  public closed(session: Session<MasterPeer>): void {
    const peer = session.user
    if (peer === null) return

    const application = this.services.application
    application.timers.cancel(peer.noAuth)
    application.timers.cancel(peer.hangUp)
    peer.noAuth = null
    peer.hangUp = null
    application.detach(peer)
  }

  /**
   * Runs an operation and sends its answer, or the reason it failed
   * @param session the connection
   * @param packet what the client sent
   * @param code operation a failure is answered under
   * @param work what the operation does
   */
  private answer(
    session: Session<MasterPeer>,
    packet: Packet,
    code: number,
    work: (peer: MasterPeer) => ReplyAdapter | null,
  ): void {
    const peer = session.user
    if (peer === null) return

    let reply: ReplyAdapter | null
    try {
      reply = work(peer)
    } catch (cause) {
      const fault = MasterFault.from(cause)

      reply = UnknownResponse.failure(code, fault.code, fault.message)
    }

    if (reply !== null) peer.send(reply.to(packet))
  }

  /**
   * Runs the lobby part of a create or join and keeps the flood counters
   * @param peer who's asking
   * @param code operation a failure is answered under
   * @param work what the lobby does
   */
  private queued(
    peer: MasterPeer,
    code: number,
    work: () => ReplyAdapter | null,
  ): ReplyAdapter | null {
    peer.concurrentJoins += 1

    let reply: ReplyAdapter | null
    try {
      reply = work()
    } catch (cause) {
      const fault = MasterFault.from(cause)

      reply = UnknownResponse.failure(code, fault.code, fault.message)
    }

    if (reply === null) return null

    peer.concurrentJoins -= 1
    if (reply.succeeded) peer.successfulJoins += 1

    return reply
  }

  /**
   * The lobby a create, join or random join runs in
   * @param peer who's asking
   * @param lobby what the request names, or null
   */
  private lobby(peer: MasterPeer, lobby: Lobby | null): AppLobby {
    return this.services.application.lobby(
      peer,
      lobby?.name ?? null,
      lobby?.type ?? LobbyType.DEFAULT,
    )
  }

  /**
   * Checks the properties and reserved users of a create or join
   * @param peer who's asking
   * @param name name of the game, or null
   * @param properties properties the client sent, or null
   * @param users user ids to keep seats for, or null
   */
  private placement(
    peer: MasterPeer,
    name: string | null,
    properties: PhotonHashtable | null,
    users: readonly string[] | null,
  ): Placement {
    const known =
      properties === null || properties.size === 0
        ? null
        : WellKnownProperties.request(properties)
    const wanted = users ?? known?.expectedUsers ?? null
    const unique = wanted === null ? null : [...new Set<string>(wanted)]

    if (unique !== null) {
      const needed =
        unique.length + (unique.includes(peer.userId ?? '') ? 0 : 1)
      const most = known?.maxPlayers ?? 0
      if (most !== 0 && needed > most) {
        throw MasterFault.invalid(
          'Reserved slots count is bigger then max player value',
        )
      }

      if (unique.includes('')) {
        throw MasterFault.invalid(ErrorMessage.SLOT_CAN_NOT_HAVE_EMPTY_NAME)
      }
    }

    return { name, properties: known?.table ?? properties, users: unique }
  }

  /**
   * Creates the game a random join falls back to
   * @param peer who's asking
   * @param packet what they asked for
   */
  private fallback(peer: MasterPeer, packet: JoinRandomGameRequest): Seat {
    if (packet.joinMode !== JoinMode.CREATE_IF_NOT_EXISTS) {
      throw MasterFault.of(ErrorCode.NO_RANDOM_MATCH_FOUND, 'No match found')
    }

    const lobby = this.lobby(peer, packet.lobby)
    return lobby.create(
      peer,
      this.placement(
        peer,
        packet.roomName,
        peer.properties(packet.properties ?? packet.gameProperties),
        packet.expectedUsers,
      ),
    )
  }

  /**
   * Why a filter is refused for what it holds, or null
   * @param query the filter, or null
   * @param single whether a semicolon counts too
   */
  private forbidden(query: string | null, single: boolean): MasterFault | null {
    const settings = this.services.application.settings
    if (query === null || query === '' || settings.onlyLogQueryDataErrors) {
      return null
    }

    if (single && query.includes(';')) {
      return MasterFault.invalid(ErrorMessage.SEMICOLON_IN_QUERY_DATA)
    }

    const word = settings.wrongWordsForQueryData.find(
      (wrong: string): boolean => query.includes(wrong),
    )

    return word === undefined
      ? null
      : MasterFault.invalid(ErrorMessage.WORD_IN_QUERY_DATA, word)
  }

  /**
   * Switches lobby statistics on or off for a client
   * @param peer who asked
   * @param wanted whether they want them
   */
  private watch(peer: MasterPeer, wanted: boolean): void {
    const statistics = this.services.application.lobbyStats

    peer.lobbyStats = wanted
    if (wanted) statistics.subscribe(peer)
    else statistics.unsubscribe(peer)
  }

  /**
   * Runs a WebRPC call through the configured service
   * @param peer who's calling
   * @param packet path and parameters of the call
   */
  private async call(
    peer: MasterPeer,
    packet: WebRpcRequest,
  ): Promise<UnknownResponse> {
    const settings = this.services.application.settings
    const service = settings.rpc
    if (service === null)
      throw MasterFault.denied(ErrorMessage.RPC_IS_NOT_SETUP)

    const limit = settings.webRpcHttpCallsLimit
    if (peer.calls.exceeds(settings.clock(), limit)) {
      throw MasterFault.of(
        ErrorCode.HTTP_LIMIT_REACHED,
        ErrorMessage.HTTP_FORWARDED_OPERATIONS_LIMIT_REACHED,
      )
    }

    return WebRpcRelay.run(
      service,
      packet,
      peer.userId,
      peer.token?.authCookie ?? null,
    )
  }

  /**
   * Finishes the login of a client whose init request brought a token
   * @param peer who connected
   * @param photon what's known about the connection
   * @param token what the init request brought
   */
  private async admit(
    peer: MasterPeer,
    photon: PhotonPeer,
    token: AuthToken,
  ): Promise<void> {
    const refusal = this.refusal(photon, token)
    if (refusal !== null) {
      peer.send(
        Envelope.reliable<OperationResponse>(
          OperationResponse.failure(
            OperationCode.AUTHENTICATE_ONCE,
            refusal.code,
            refusal.message,
          ),
        ),
      )
      await peer.session.close()
      return
    }

    this.enter(peer, token, false)
    peer.send(OnceAnswer.master(this.services.gate.seal(token)))
  }

  /**
   * Why a good token still doesn't get a client in, or null
   * @param photon what's known about the connection
   * @param token what the client brought
   */
  private refusal(photon: PhotonPeer, token: AuthToken): MasterFault | null {
    const application = this.services.application
    if (application.settings.requireSecureConnection && !photon.secure) {
      return MasterFault.of(
        ErrorCode.SECURE_CONNECTION_REQUIRED,
        ErrorMessage.SECURE_CONNECTION_REQUIRED,
      )
    }

    if (application.blocked(token.userId)) {
      return MasterFault.of(ErrorCode.USER_BLOCKED, ErrorMessage.USER_BLOCKED)
    }

    return null
  }

  /**
   * Marks a client as logged in
   * @param peer who's in
   * @param token what they hold from now on
   * @param lobbyStats whether they asked for lobby statistics
   */
  private enter(peer: MasterPeer, token: AuthToken, lobbyStats: boolean): void {
    peer.token = token
    peer.userId = token.userId
    peer.stage = PeerStage.AUTHENTICATED
    peer.lobbyStats = lobbyStats
    this.services.application.attach(peer)
  }

  /**
   * Works through one authenticate request
   * @param peer who's logging in
   * @param packet token or credentials
   */
  private async login(
    peer: MasterPeer,
    packet: AuthenticateRequest,
  ): Promise<void> {
    if (this.services.gate.tokened(packet)) {
      await this.byToken(peer, packet)
      return
    }

    const credentials = packet.credentials
    const data = credentials?.authentication?.data ?? null
    if (
      data !== null &&
      data.kind !== Kind.STRING &&
      data.kind !== Kind.BYTES
    ) {
      throw MasterFault.invalid(ErrorMessage.INVALID_TYPE_FOR_AUTH_DATA)
    }

    const fault = this.services.applications.fault(
      credentials?.applicationId ?? null,
      credentials?.appVersion ?? null,
    )
    if (fault !== null) {
      throw MasterFault.of(ErrorCode.INVALID_AUTHENTICATION, fault)
    }

    if (this.services.authenticator.enabled) {
      await this.custom(peer, packet)
      return
    }

    const given = credentials?.userId ?? null
    const userId = MasterHandler.named(given)
    const token = this.issue(packet, userId, {})

    this.enter(peer, token, packet.lobbyStats)
    peer.send(
      AuthenticateResponse.success(
        Grant.of(null, this.sealed(token), userId === given ? null : userId),
      ).to(packet),
    )
    this.greet(peer)
  }

  /**
   * Logs a client in by the token it brought
   * @param peer who's logging in
   * @param packet the token
   */
  private async byToken(
    peer: MasterPeer,
    packet: AuthenticateRequest,
  ): Promise<void> {
    const verdict = this.services.gate.verify(packet.token)
    const token = verdict.token
    if (token === null) {
      throw MasterFault.of(
        verdict.refusal?.code ?? ErrorCode.INVALID_AUTHENTICATION,
        verdict.refusal?.message ?? ErrorMessage.AUTH_TOKEN_TYPE_NOT_SUPPORTED,
      )
    }

    const photon = PhotonPeer.of(peer.session.channel)
    const application = this.services.application
    if (application.blocked(token.userId)) {
      throw MasterFault.of(ErrorCode.USER_BLOCKED, ErrorMessage.USER_BLOCKED)
    }

    if (
      application.settings.requireSecureConnection &&
      photon?.secure !== true
    ) {
      peer.send(
        AuthenticateResponse.failure(
          ErrorCode.SECURE_CONNECTION_REQUIRED,
          ErrorMessage.SECURE_CONNECTION_REQUIRED,
        ).to(packet),
      )
      await peer.session.close()
      return
    }

    const userId = token.userId
    this.enter(peer, token, packet.lobbyStats)
    peer.send(
      AuthenticateResponse.success(
        Grant.master(
          PhotonValue.string(this.services.gate.seal(token)),
          userId === null || userId === '' ? null : userId,
        ),
      ).to(packet),
    )
    this.greet(peer)
  }

  /**
   * Logs a client in through custom authentication
   * @param peer who's logging in
   * @param packet credentials and auth values
   */
  private async custom(
    peer: MasterPeer,
    packet: AuthenticateRequest,
  ): Promise<void> {
    const credentials = packet.credentials
    const attempt: AuthenticationAttempt = {
      type:
        credentials?.authentication?.type ?? CustomAuthenticationType.CUSTOM,
      parameters: credentials?.authentication?.parameters ?? null,
      data: credentials?.authentication?.data ?? null,
      applicationId: credentials?.applicationId ?? null,
      applicationVersion: credentials?.appVersion ?? null,
      userId: credentials?.userId ?? null,
    }

    peer.stage = PeerStage.AUTHENTICATING

    let result: AuthenticationResult
    try {
      result = await this.services.authenticator.authenticate(attempt)
    } catch (cause) {
      if (!(cause instanceof AuthenticationFailure)) throw cause

      throw MasterFault.of(
        ErrorCode.CUSTOM_AUTHENTICATION_FAILED,
        cause.message,
      )
    }

    peer.stage = PeerStage.INITIAL
    if (!peer.session.channel.isActive) return

    if (result.code === CustomAuthenticationResult.DATA) {
      peer.send(
        AuthenticateResponse.success(
          Grant.of(
            null,
            null,
            null,
            null,
            null,
            null,
            MasterHandler.dictionary(result.data),
          ),
        ).to(packet),
      )
      return
    }

    if (result.code !== CustomAuthenticationResult.OK) {
      throw MasterFault.of(
        ErrorCode.CUSTOM_AUTHENTICATION_FAILED,
        result.message ?? '',
      )
    }

    const provided = result.userId
    const userId = MasterHandler.named(
      provided === null || provided === ''
        ? (credentials?.userId ?? null)
        : provided,
    )
    const token = this.issue(packet, userId, result.cookie ?? {})
    const writer = ParameterWriter.of(OperationCode.AUTHENTICATE)

    this.grants.write(
      Grant.of(
        null,
        this.sealed(token),
        userId,
        result.nickname,
        null,
        null,
        MasterHandler.dictionary(result.data),
      ),
      writer,
    )
    this.enter(peer, token, packet.lobbyStats)
    peer.send(
      UnknownResponse.of(
        OperationCode.AUTHENTICATE,
        ErrorCode.OK,
        result.message,
        writer.parameters,
      ).to(packet),
    )
    this.greet(peer)
  }

  /**
   * Sends a fresh login its first lobby statistics, if it asked for them
   * @param peer who just logged in
   */
  private greet(peer: MasterPeer): void {
    if (peer.lobbyStats) this.services.application.lobbyStats.subscribe(peer)
  }

  /**
   * A new token for a login that brought none
   * @param packet what the client sent
   * @param userId who the token is for
   * @param cookie values custom authentication wants remembered
   */
  private issue(
    packet: AuthenticateRequest,
    userId: string,
    cookie: Readonly<Record<string, unknown>>,
  ): AuthToken {
    const authority = this.services.authority
    if (authority === null) {
      throw new Error(ErrorMessage.AUTH_TOKEN_TYPE_NOT_SUPPORTED)
    }

    const credentials = packet.credentials
    const application = credentials?.applicationId ?? null
    const version = credentials?.appVersion ?? null

    return authority.issue({
      /**
       * Who the token is for
       */
      userId,
      /**
       * What custom authentication wants remembered
       */
      authCookie: cookie,
      /**
       * Bit flags the servers pass along
       */
      flags: packet.flags ?? 0,
      /**
       * Custom unless the client said otherwise
       */
      customAuthProvider:
        credentials?.authentication?.type ?? CustomAuthenticationType.CUSTOM,
      ...(application === null ? {} : { applicationId: application }),
      ...(version === null ? {} : { applicationVersion: version }),
    })
  }

  /**
   * A token as the value a client is sent
   * @param token what to seal
   */
  private sealed(token: AuthToken): PhotonValue {
    const authority = this.services.authority
    if (authority === null) {
      throw new Error(ErrorMessage.AUTH_TOKEN_TYPE_NOT_SUPPORTED)
    }

    return PhotonValue.string(authority.seal(token, false))
  }
}
