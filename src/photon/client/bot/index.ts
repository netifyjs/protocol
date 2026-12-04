import type { PacketType } from '../../../dispatch/route/index.ts'
import { ErrorCode } from '../../balancing/code/error/index.ts'
import { JoinMode } from '../../balancing/code/join/index.ts'
import { ReceiverGroup } from '../../balancing/code/receiver/index.ts'
import { Credentials } from '../../balancing/entity/credentials/index.ts'
import type { RoomEntry } from '../../balancing/entity/entry/index.ts'
import type { Grant } from '../../balancing/entity/grant/index.ts'
import type { Lobby } from '../../balancing/entity/lobby/index.ts'
import { RoomOptions } from '../../balancing/entity/options/index.ts'
import type { PacketAdapter } from '../../balancing/packet/adapter/index.ts'
import { AuthenticateRequest } from '../../balancing/packet/authenticate/request/index.ts'
import { AuthenticateResponse } from '../../balancing/packet/authenticate/response/index.ts'
import { CreateGameRequest } from '../../balancing/packet/game/create/request/index.ts'
import { CreateGameResponse } from '../../balancing/packet/game/create/response/index.ts'
import { JoinGameRequest } from '../../balancing/packet/game/join/request/index.ts'
import { JoinGameResponse } from '../../balancing/packet/game/join/response/index.ts'
import { JoinRandomGameRequest } from '../../balancing/packet/game/random/request/index.ts'
import { JoinRandomGameResponse } from '../../balancing/packet/game/random/response/index.ts'
import { LeaveRequest } from '../../balancing/packet/leave/request/index.ts'
import { LeaveResponse } from '../../balancing/packet/leave/response/index.ts'
import { JoinLobbyRequest } from '../../balancing/packet/lobby/join/request/index.ts'
import { JoinLobbyResponse } from '../../balancing/packet/lobby/join/response/index.ts'
import { AuthenticateOnceRequest } from '../../balancing/packet/once/request/index.ts'
import { AuthenticateOnceResponse } from '../../balancing/packet/once/response/index.ts'
import { SetPropertiesRequest } from '../../balancing/packet/properties/set/request/index.ts'
import { SetPropertiesResponse } from '../../balancing/packet/properties/set/response/index.ts'
import { RaiseEventRequest } from '../../balancing/packet/raise/request/index.ts'
import type { Reply } from '../../balancing/packet/reply/index.ts'
import { ServerRole, type ServerRoleId } from '../../balancing/role/index.ts'
import type { PhotonHashtable } from '../../binary/hashtable/index.ts'
import type { PhotonValue } from '../../binary/value/index.ts'
import type { EncryptionData } from '../../crypto/data/index.ts'
import { EncryptionMode } from '../../crypto/mode/index.ts'
import {
  ConnectionProtocol,
  type ConnectionProtocolId,
} from '../../crypto/protocol/index.ts'
import type { InitFields } from '../../message/init/request/index.ts'
import { Subprotocol } from '../../websocket/subprotocol/index.ts'
import { ClientConnection } from '../connection/index.ts'
import { ServerEndpoint } from '../endpoint/index.ts'
import { OperationFailure } from '../failure/index.ts'
import type { ClientOptions } from '../options/index.ts'

/**
 * Which server a client is talking to
 */
export type ClientPlace = 'master' | 'game'

/**
 * What a Master answers a client that asked for a room
 */
type Referral = Reply & {
  /**
   * Game Server address, or null
   */
  readonly address: string | null

  /**
   * Name of the room, or null
   */
  readonly roomName: string | null

  /**
   * A renewed token, or null
   */
  readonly token: PhotonValue | null
}

/**
 * What a Game Server answers a client that entered a room
 */
type Entrance = Reply & {
  /**
   * The room as the client finds it, or null
   */
  readonly entry: RoomEntry | null
}

/**
 * A client that logs in, finds rooms and plays the way a Photon SDK does
 * @class
 */
export class PhotonClient {
  /**
   * Region a client asks for unless told otherwise
   */
  public static readonly REGION: string = 'eu'

  /**
   * How the client connects and who it is
   */
  private readonly options: ClientOptions

  /**
   * The connection to the current server, or null
   */
  private connection: ClientConnection | null

  /**
   * Which server the client is talking to, or null
   */
  private where: ClientPlace | null

  /**
   * Where the Master listens, or null
   */
  private master: ServerEndpoint | null

  /**
   * Token the servers handed out, or null
   */
  private ticket: PhotonValue | null

  /**
   * Secrets every connection is encrypted with, or null
   */
  private secrets: EncryptionData | null

  /**
   * Who the servers say is playing, or null
   */
  private user: string | null

  /**
   * Name of the room the client is in, or null
   */
  private entered: string | null

  /**
   * The client's actor number in its room
   */
  private actor: number

  /**
   * @param options how the client connects and who it is
   */
  private constructor(options: ClientOptions) {
    this.options = options
    this.connection = null
    this.where = null
    this.master = null
    this.ticket = null
    this.secrets = null
    this.user = null
    this.entered = null
    this.actor = 0
  }

  /**
   * A client that connects once told to
   * @param options how the client connects and who it is
   */
  public static of(options: ClientOptions): PhotonClient {
    return new PhotonClient(options)
  }

  /**
   * Which server the client is talking to, or null
   */
  public get place(): ClientPlace | null {
    return this.where
  }

  /**
   * Address of the server the client is talking to, or null
   */
  public get address(): string | null {
    return this.connection?.endpoint.address ?? null
  }

  /**
   * Who the servers say is playing, or null
   */
  public get userId(): string | null {
    return this.user
  }

  /**
   * Token the servers handed out, or null
   */
  public get token(): PhotonValue | null {
    return this.ticket
  }

  /**
   * Name of the room the client is in, or null
   */
  public get room(): string | null {
    return this.entered
  }

  /**
   * The client's actor number in its room
   */
  public get actorNumber(): number {
    return this.actor
  }

  /**
   * Whether operations to the current server can go out encrypted
   */
  public get confidential(): boolean {
    return this.connection?.confidential ?? false
  }

  /**
   * Whether the transport to the current server is itself encrypted
   */
  public get secure(): boolean {
    return this.connection?.secure ?? false
  }

  /**
   * Logs in at the Name Server and moves on to the Master it names
   */
  public async connect(): Promise<this> {
    const options = this.options
    const name = await this.dial(
      ServerEndpoint.of(options.hostname, options.port),
      ServerRole.NAME,
      true,
    )

    let grant: Grant | null
    try {
      grant = await this.login(name)
    } finally {
      await name.quit()
    }

    if (grant?.address == null) throw new Error('Master address is missing')
    this.master = ServerEndpoint.parse(grant.address)
    this.ticket = grant.token
    this.user = grant.userId
    this.secrets = options.once === true ? grant.encryptionData : null

    await this.arrive()

    return this
  }

  /**
   * Joins a lobby on the Master
   * @param lobby which lobby, the default one by default
   */
  public async joinLobby(lobby: Lobby | null = null): Promise<void> {
    PhotonClient.check(
      await this.at('master').ask<JoinLobbyResponse>(
        JoinLobbyRequest.of(lobby),
        JoinLobbyResponse,
      ),
    )
  }

  /**
   * Creates a room and enters it on the Game Server the Master picks
   * @param name name of the room, null for one the Master makes up
   * @param options how the room behaves
   * @param properties what other players see of this one, or null
   */
  public async createRoom(
    name: string | null,
    options: RoomOptions = RoomOptions.of(null),
    properties: PhotonHashtable | null = null,
  ): Promise<RoomEntry> {
    const referral = await this.at('master').ask<CreateGameResponse>(
      CreateGameRequest.master(name),
      CreateGameResponse,
    )
    const room = PhotonClient.referred(referral, name)

    return this.enter<CreateGameResponse>(
      referral,
      room,
      CreateGameRequest.game(room, options, properties),
      CreateGameResponse,
    )
  }

  /**
   * Enters a room by its name
   * @param name name of the room
   * @param properties what other players see of this one, or null
   * @param mode whether the room may be made or an old seat taken back
   */
  public async joinRoom(
    name: string,
    properties: PhotonHashtable | null = null,
    mode: number = JoinMode.DEFAULT,
  ): Promise<RoomEntry> {
    const referral = await this.at('master').ask<JoinGameResponse>(
      JoinGameRequest.master(name, mode),
      JoinGameResponse,
    )
    const room = PhotonClient.referred(referral, name)

    return this.enter<JoinGameResponse>(
      referral,
      room,
      JoinGameRequest.game(room, RoomOptions.of(null), properties, mode),
      JoinGameResponse,
    )
  }

  /**
   * Enters any room that fits
   * @param filter properties the room must have, or null
   * @param properties what other players see of this one, or null
   */
  public async joinRandomRoom(
    filter: PhotonHashtable | null = null,
    properties: PhotonHashtable | null = null,
  ): Promise<RoomEntry> {
    const referral = await this.at('master').ask<JoinRandomGameResponse>(
      JoinRandomGameRequest.of(filter),
      JoinRandomGameResponse,
    )
    const room = PhotonClient.referred(referral, null)

    return this.enter<JoinGameResponse>(
      referral,
      room,
      JoinGameRequest.game(room, RoomOptions.of(null), properties),
      JoinGameResponse,
    )
  }

  /**
   * Takes back the seat a dropped connection left in a room
   * @param name name of the room
   */
  public rejoinRoom(name: string): Promise<RoomEntry> {
    return this.joinRoom(name, null, JoinMode.REJOIN_ONLY)
  }

  /**
   * Raises an event in the room
   * @param code event code
   * @param data what the event carries, or null
   * @param receivers which players get it, the others by default
   */
  public raise(
    code: number,
    data: PhotonValue | null = null,
    receivers: number = ReceiverGroup.OTHERS,
  ): void {
    this.at('game').send(RaiseEventRequest.of(code, data, undefined, receivers))
  }

  /**
   * Changes properties of the room
   * @param properties what to set
   */
  public async setRoomProperties(properties: PhotonHashtable): Promise<void> {
    PhotonClient.check(
      await this.at('game').ask<SetPropertiesResponse>(
        SetPropertiesRequest.room(properties),
        SetPropertiesResponse,
      ),
    )
  }

  /**
   * Changes the client's own properties
   * @param properties what to set
   */
  public async setPlayerProperties(properties: PhotonHashtable): Promise<void> {
    PhotonClient.check(
      await this.at('game').ask<SetPropertiesResponse>(
        SetPropertiesRequest.actor(this.actor, properties),
        SetPropertiesResponse,
      ),
    )
  }

  /**
   * Leaves the room and goes back to the Master
   * @param inactive whether the seat is kept for a rejoin
   */
  public async leaveRoom(inactive = false): Promise<void> {
    const game = this.at('game')
    PhotonClient.check(
      await game.ask<LeaveResponse>(LeaveRequest.of(inactive), LeaveResponse),
    )

    await game.quit()
    await this.arrive()
  }

  /**
   * The next packet of one kind the current server sends
   * @param type class of the packet
   */
  public next<P>(type: PacketType<P>): Promise<P> {
    if (this.connection === null) throw new Error('Client is not connected')

    return this.connection.next<P>(type)
  }

  /**
   * Sends a packet to the current server
   * @param packet what to send
   * @param encrypted whether it goes out encrypted
   */
  public send(packet: PacketAdapter, encrypted = false): void {
    if (this.connection === null) throw new Error('Client is not connected')

    this.connection.send(packet, encrypted)
  }

  /**
   * Resolves once the current server has closed the connection
   */
  public async dropped(): Promise<void> {
    await this.connection?.closed
  }

  /**
   * Cuts the connection the way a lost network does
   */
  public async drop(): Promise<void> {
    await this.connection?.cut()
    this.forget()
  }

  /**
   * Goes back to the Master on the token the client holds
   */
  public async reconnect(): Promise<void> {
    if (this.connection?.open === true) await this.connection.quit()

    await this.arrive()
  }

  /**
   * Says goodbye to the current server
   */
  public async disconnect(): Promise<void> {
    await this.connection?.quit()
    this.forget()
  }

  /**
   * Throws for an answer that reports a failure
   * @param reply what the server answered
   */
  private static check(reply: Reply): void {
    if (reply.returnCode !== ErrorCode.OK) throw OperationFailure.of(reply)
  }

  /**
   * The room a Master's answer sends the client to
   * @param referral what the Master answered
   * @param asked name the client asked for, or null
   */
  private static referred(referral: Referral, asked: string | null): string {
    PhotonClient.check(referral)

    const room = referral.roomName ?? asked
    if (room === null) throw new Error('Room name is missing')

    return room
  }

  /**
   * The transport as the protocol numbers it
   */
  private get protocol(): ConnectionProtocolId {
    switch (this.options.transport) {
      case 'udp':
        return ConnectionProtocol.UDP
      case 'tcp':
        return ConnectionProtocol.TCP
      case 'webSocket':
        return ConnectionProtocol.WEB_SOCKET
      default:
        return ConnectionProtocol.WEB_SOCKET_SECURE
    }
  }

  /**
   * Whether logins go out encrypted
   */
  private get encrypting(): boolean {
    return this.options.encrypt ?? this.options.protocol !== Subprotocol.JSON
  }

  /**
   * The connection to one kind of server
   * @param place which server the client must be talking to
   */
  private at(place: ClientPlace): ClientConnection {
    if (this.connection === null || this.where !== place) {
      throw new Error('Client is somewhere else')
    }

    return this.connection
  }

  /**
   * Forgets the current server and the room
   */
  private forget(): void {
    this.connection = null
    this.where = null
    this.entered = null
    this.actor = 0
  }

  /**
   * Connects to one server and agrees on a key if logins need one
   * @param endpoint where the server listens
   * @param role which server it is
   * @param fresh whether the client has no token to show yet
   */
  private async dial(
    endpoint: ServerEndpoint,
    role: ServerRoleId,
    fresh: boolean,
  ): Promise<ClientConnection> {
    const options = this.options
    const once = options.once === true && !fresh
    const init: InitFields = {
      protocol: options.protocol ?? Subprotocol.GP_BINARY_V18,
      application: options.application,
      ipv6: endpoint.ipv6,
      ...(once ? { token: this.ticket } : {}),
    }
    const connection = await ClientConnection.open(
      endpoint,
      role,
      options,
      init,
      once ? this.secrets : null,
    )
    if (!once && this.encrypting) await connection.encrypt()

    return connection
  }

  /**
   * Logs in at the Name Server
   * @param name the connection to it
   */
  private async login(name: ClientConnection): Promise<Grant | null> {
    const options = this.options
    const credentials = Credentials.of(
      options.application,
      options.version,
      options.region ?? PhotonClient.REGION,
      options.userId ?? null,
      options.authentication ?? null,
    )

    if (options.once === true) {
      const answer = await name.ask<AuthenticateOnceResponse>(
        AuthenticateOnceRequest.of(
          this.protocol,
          options.transport === 'udp'
            ? EncryptionMode.DATAGRAM
            : EncryptionMode.PAYLOAD,
          credentials,
        ),
        AuthenticateOnceResponse,
        this.encrypting,
      )
      PhotonClient.check(answer)

      return answer.grant
    }

    const answer = await name.ask<AuthenticateResponse>(
      AuthenticateRequest.full(credentials),
      AuthenticateResponse,
      this.encrypting,
    )
    PhotonClient.check(answer)

    return answer.grant
  }

  /**
   * Shows a server the token and keeps the one it hands back
   * @param connection the connection to a Master or a Game Server
   */
  private async authenticate(connection: ClientConnection): Promise<void> {
    const token = this.ticket
    if (token === null) throw new Error('Token is missing')

    const answer =
      this.options.once === true
        ? await connection.next<AuthenticateOnceResponse>(
            AuthenticateOnceResponse,
          )
        : await connection.ask<AuthenticateResponse>(
            AuthenticateRequest.token(token),
            AuthenticateResponse,
            this.encrypting,
          )
    PhotonClient.check(answer)

    this.ticket = answer.grant?.token ?? token
    this.user = answer.grant?.userId ?? this.user
  }

  /**
   * Connects to the Master and logs in by token
   */
  private async arrive(): Promise<void> {
    if (this.master === null) throw new Error('Client never logged in')

    this.forget()
    const connection = await this.dial(this.master, ServerRole.MASTER, false)
    await this.authenticate(connection)

    this.connection = connection
    this.where = 'master'
  }

  /**
   * Follows a Master's answer to a Game Server and enters the room there
   * @param referral what the Master answered
   * @param room name of the room
   * @param request what the Game Server is asked
   * @param type class of the Game Server's answer
   */
  private async enter<P extends Entrance>(
    referral: Referral,
    room: string,
    request: PacketAdapter,
    type: PacketType<P>,
  ): Promise<RoomEntry> {
    if (referral.address === null) throw new Error('Game address is missing')

    this.ticket = referral.token ?? this.ticket
    await this.at('master').quit()
    this.forget()

    const game = await this.dial(
      ServerEndpoint.parse(referral.address),
      ServerRole.GAME,
      false,
    )
    await this.authenticate(game)
    this.connection = game
    this.where = 'game'

    const answer = await game.ask<P>(request, type)
    const entry = answer.entry
    if (answer.returnCode !== ErrorCode.OK || entry === null) {
      await game.quit()
      await this.arrive()
      throw OperationFailure.of(answer)
    }

    this.entered = room
    this.actor = entry.actorNumber

    return entry
  }
}
