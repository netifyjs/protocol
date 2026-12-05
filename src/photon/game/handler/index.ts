import { IdleStateEvent } from '@netifyjs/netify'
import { Closed, Opened } from '../../../dispatch/event/index.ts'
import { on, when } from '../../../dispatch/route/index.ts'
import type { Session } from '../../../dispatch/session/index.ts'
import { ErrorCode } from '../../balancing/code/error/index.ts'
import { JoinMode } from '../../balancing/code/join/index.ts'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import { Grant } from '../../balancing/entity/grant/index.ts'
import { AuthenticateRequest } from '../../balancing/packet/authenticate/request/index.ts'
import { AuthenticateResponse } from '../../balancing/packet/authenticate/response/index.ts'
import { AuthEvent } from '../../balancing/packet/event/auth/index.ts'
import { CreateGameRequest } from '../../balancing/packet/game/create/request/index.ts'
import { DebugGameRequest } from '../../balancing/packet/game/debug/request/index.ts'
import { DebugGameResponse } from '../../balancing/packet/game/debug/response/index.ts'
import { JoinGameRequest } from '../../balancing/packet/game/join/request/index.ts'
import { ChangeGroupsRequest } from '../../balancing/packet/groups/request/index.ts'
import { LeaveRequest } from '../../balancing/packet/leave/request/index.ts'
import { PingRequest } from '../../balancing/packet/ping/request/index.ts'
import { PingResponse } from '../../balancing/packet/ping/response/index.ts'
import { GetPropertiesRequest } from '../../balancing/packet/properties/get/request/index.ts'
import { SetPropertiesRequest } from '../../balancing/packet/properties/set/request/index.ts'
import { RaiseEventRequest } from '../../balancing/packet/raise/request/index.ts'
import { WebRpcRequest } from '../../balancing/packet/rpc/request/index.ts'
import { WebRpcResponse } from '../../balancing/packet/rpc/response/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import { LeaveReason } from '../../hooks/reason/index.ts'
import { InitRequest } from '../../message/init/request/index.ts'
import { OnceAnswer } from '../../message/once/index.ts'
import { PhotonPeer } from '../../message/peer/index.ts'
import { WebRpcFault } from '../../rpc/fault/index.ts'
import { WebRpcRelay } from '../../rpc/relay/index.ts'
import type { Authenticator } from '../authenticator/index.ts'
import type { Clock } from '../clock/index.ts'
import { EntrySetup } from '../entry/index.ts'
import { Fault } from '../fault/index.ts'
import type { CallGuard } from '../guard/index.ts'
import { GamePeer } from '../peer/index.ts'
import type { Herald } from '../report/index.ts'
import type { Rooms } from '../rooms/index.ts'
import type { GameConfiguration } from '../settings/index.ts'

/**
 * What the operations of a Game Server work with
 */
export type GameServices = {
  /**
   * Limits and waits
   */
  readonly configuration: GameConfiguration

  /**
   * Tells the time and runs the waits
   */
  readonly clock: Clock

  /**
   * Every room of the server
   */
  readonly rooms: Rooms

  /**
   * Tells the Master what happens
   */
  readonly herald: Herald

  /**
   * Decides who gets in
   */
  readonly authenticator: Authenticator

  /**
   * Decides which WebRPC calls go out
   */
  readonly guard: CallGuard

  /**
   * Everyone connected right now
   */
  readonly peers: Set<GamePeer>

  /**
   * Hears about every connection that comes or goes
   */
  readonly changed: () => void
}

/**
 * Answers every operation a client sends a Game Server
 * @class
 */
export class GameHandler {
  /**
   * What the operations work with
   */
  private readonly services: GameServices

  /**
   * @param services what the operations work with
   */
  public constructor(services: GameServices) {
    this.services = services
  }

  /**
   * Counts a connection that came up
   * @param session the connection
   */
  @when<Opened>(Opened)
  public opened(session: Session<GamePeer>): void {
    this.services.peers.add(this.peer(session))
    this.services.changed()
  }

  /**
   * Takes a closed connection out of its room
   * @param session the connection
   */
  @when<Closed>(Closed)
  public closed(session: Session<GamePeer>): void {
    const peer = this.peer(session)

    peer.settle()
    peer.room?.disconnected(peer)

    this.services.peers.delete(peer)
    this.services.changed()
  }

  /**
   * Drops a connection that went quiet
   * @param session the connection
   * @param event which side went quiet
   */
  @when<IdleStateEvent>(IdleStateEvent)
  public async idle(
    session: Session<GamePeer>,
    event: IdleStateEvent,
  ): Promise<void> {
    if (event.state !== 'reader') return

    this.peer(session).reason = LeaveReason.TIMEOUT_DISCONNECT
    await session.close()
  }

  /**
   * Welcomes a client whose init request brought a good token
   * @param session the connection
   */
  @when<InitRequest>(InitRequest)
  public introduced(session: Session<GamePeer>): void {
    const peer = this.peer(session)
    if (!peer.admitted) return

    peer.send(OnceAnswer.game())
  }

  /**
   * Lets a client in on its token
   * @param session the connection
   * @param packet what the client sent
   */
  @on<AuthenticateRequest>(AuthenticateRequest)
  public async authenticate(
    session: Session<GamePeer>,
    packet: AuthenticateRequest,
  ): Promise<void> {
    const peer = this.peer(session)
    const photon = PhotonPeer.of(session.channel)
    if (photon === null) throw new Error('Connection has no message layer')

    if (this.services.configuration.requireSecureConnection && !peer.secure) {
      peer.send(
        AuthenticateResponse.failure(
          ErrorCode.SECURE_CONNECTION_REQUIRED,
          ErrorMessage.SECURE_CONNECTION_REQUIRED,
        ).to(packet),
      )
      this.part(peer)
      return
    }

    const verdict = await this.services.authenticator.verify(packet, photon)
    if (verdict.token === null) {
      peer.send(
        AuthenticateResponse.failure(
          verdict.refusal?.code ?? ErrorCode.INVALID_AUTHENTICATION,
          verdict.refusal?.message ?? null,
        ).to(packet),
      )
      return
    }

    peer.token = verdict.token
    peer.send(AuthenticateResponse.success(Grant.game()).to(packet))
  }

  /**
   * Makes a room and puts its creator in
   * @param session the connection
   * @param packet what the client sent
   */
  @on<CreateGameRequest>(CreateGameRequest)
  public create(session: Session<GamePeer>, packet: CreateGameRequest): void {
    const peer = this.peer(session)
    const setup = EntrySetup.read(packet, peer.json, peer.userId)
    if (setup.fault !== null) {
      peer.send(setup.refuse(setup.fault))
      return
    }

    const room = this.services.rooms.create(
      this.application(peer),
      this.version(peer),
      setup.roomName,
    )
    if (room === null) {
      peer.send(
        setup.refuse(
          Fault.of(
            ErrorCode.GAME_ID_ALREADY_EXISTS,
            ErrorMessage.GAME_ALREADY_EXISTS,
          ),
        ),
      )
      return
    }

    room.enter(peer, setup)
  }

  /**
   * Puts a client in a room, making it if the client asked for that
   * @param session the connection
   * @param packet what the client sent
   */
  @on<JoinGameRequest>(JoinGameRequest)
  public join(session: Session<GamePeer>, packet: JoinGameRequest): void {
    const peer = this.peer(session)
    const application = this.application(peer)
    const version = this.version(peer)
    const setup = EntrySetup.read(packet, peer.json, peer.userId)
    if (setup.fault !== null) {
      peer.send(setup.refuse(setup.fault))
      return
    }

    const rooms = this.services.rooms
    const loads = this.services.configuration.hooks?.asyncJoin ?? false
    const room =
      setup.mode === JoinMode.DEFAULT && !loads
        ? rooms.find(application, version, setup.roomName)
        : rooms.obtain(application, version, setup.roomName)
    if (room === null) {
      peer.send(
        setup.refuse(
          Fault.of(
            ErrorCode.GAME_DOES_NOT_EXIST,
            ErrorMessage.GAME_ID_DOES_NOT_EXIST,
          ),
        ),
      )
      this.services.herald.remove(application, version, setup.roomName)
      return
    }

    room.enter(peer, setup)
  }

  /**
   * Takes a client out of its room
   * @param session the connection
   * @param packet what the client sent
   */
  @on<LeaveRequest>(LeaveRequest)
  public leave(session: Session<GamePeer>, packet: LeaveRequest): void {
    const peer = this.peer(session)
    peer.room?.leave(peer, packet)
  }

  /**
   * Passes an event on and renews a token that runs out soon
   * @param session the connection
   * @param packet what the client sent
   */
  @on<RaiseEventRequest>(RaiseEventRequest)
  public raise(session: Session<GamePeer>, packet: RaiseEventRequest): void {
    const peer = this.peer(session)
    const room = peer.room
    if (room === null) return

    room.raise(peer, packet)

    const token = peer.token
    const renewal =
      token === null ? null : this.services.authenticator.renewal(token)
    if (renewal === null) return

    peer.token = renewal.token
    peer.send(AuthEvent.of(PhotonValue.string(renewal.text)))
  }

  /**
   * Changes properties of a room or an actor
   * @param session the connection
   * @param packet what the client sent
   */
  @on<SetPropertiesRequest>(SetPropertiesRequest)
  public change(
    session: Session<GamePeer>,
    packet: SetPropertiesRequest,
  ): void {
    const peer = this.peer(session)
    peer.room?.change(peer, packet)
  }

  /**
   * Reads properties of a room and its actors
   * @param session the connection
   * @param packet what the client sent
   */
  @on<GetPropertiesRequest>(GetPropertiesRequest)
  public inspect(
    session: Session<GamePeer>,
    packet: GetPropertiesRequest,
  ): void {
    const peer = this.peer(session)
    peer.room?.inspect(peer, packet)
  }

  /**
   * Moves a client in and out of interest groups
   * @param session the connection
   * @param packet what the client sent
   */
  @on<ChangeGroupsRequest>(ChangeGroupsRequest)
  public regroup(
    session: Session<GamePeer>,
    packet: ChangeGroupsRequest,
  ): void {
    const peer = this.peer(session)
    peer.room?.regroup(peer, packet)
  }

  /**
   * Answers a ping
   * @param session the connection
   * @param packet what the client sent
   */
  @on<PingRequest>(PingRequest)
  public ping(session: Session<GamePeer>, packet: PingRequest): void {
    this.peer(session).send(PingResponse.success().to(packet))
  }

  /**
   * Describes a room to whoever debugs it, if that's allowed
   * @param session the connection
   * @param packet what the client sent
   */
  @on<DebugGameRequest>(DebugGameRequest)
  public debug(session: Session<GamePeer>, packet: DebugGameRequest): void {
    const peer = this.peer(session)
    if (!this.services.configuration.allowDebugGame) {
      peer.send(
        DebugGameResponse.failure(
          ErrorCode.OPERATION_DENIED,
          ErrorMessage.NOT_AUTHORIZED,
        ).to(packet),
      )
      return
    }

    const room = this.services.rooms.find(
      this.application(peer),
      this.version(peer),
      packet.roomName,
    )
    peer.send(
      room === null
        ? DebugGameResponse.failure(
            ErrorCode.GAME_DOES_NOT_EXIST,
            ErrorMessage.GAME_ID_DOES_NOT_EXIST,
          ).to(packet)
        : DebugGameResponse.success(null, null, room.debug()).to(packet),
    )
  }

  /**
   * Runs a WebRPC call
   * @param session the connection
   * @param packet path and parameters of the call
   */
  @on<WebRpcRequest>(WebRpcRequest)
  public async rpc(
    session: Session<GamePeer>,
    packet: WebRpcRequest,
  ): Promise<void> {
    const peer = this.peer(session)
    const service = this.services.guard.admit(peer)
    if (service instanceof Fault) {
      peer.send(
        WebRpcResponse.failure(service.code, service.message).to(packet),
      )
      return
    }

    try {
      const answer = await WebRpcRelay.run(
        service,
        packet,
        peer.token?.userId ?? null,
        peer.authCookie,
      )

      peer.send(answer.to(packet))
    } catch (cause) {
      const fault = WebRpcFault.from(cause)

      peer.send(WebRpcResponse.failure(fault.code, fault.message).to(packet))
    }
  }

  /**
   * The peer of a connection
   * @param session the connection
   */
  private peer(session: Session<GamePeer>): GamePeer {
    if (session.user !== null) return session.user

    const peer = GamePeer.of(session.channel, this.services.clock.now())
    session.user = peer

    return peer
  }

  /**
   * Application a client's token names
   * @param peer the client
   */
  private application(peer: GamePeer): string {
    return peer.token?.applicationId ?? ''
  }

  /**
   * Application version a client's token names
   * @param peer the client
   */
  private version(peer: GamePeer): string {
    return peer.token?.applicationVersion ?? ''
  }

  /**
   * Hangs up on a client after the usual wait
   * @param peer the client
   */
  private part(peer: GamePeer): void {
    peer.part(this.services.clock, this.services.configuration.disconnectDelay)
  }
}
