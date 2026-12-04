import type { PhotonHashtable } from '../../../../../binary/hashtable/index.ts'
import type { PhotonValue } from '../../../../../binary/value/index.ts'
import { JoinMode } from '../../../../code/join/index.ts'
import type { Lobby } from '../../../../entity/lobby/index.ts'
import type { RoomOptions } from '../../../../entity/options/index.ts'
import { PacketAdapter } from '../../../adapter/index.ts'

/**
 * Asks to enter a room by name
 * @class
 */
export class JoinGameRequest extends PacketAdapter {
  /**
   * Name of the room
   */
  public readonly roomName: string

  /**
   * One of the join modes
   */
  public readonly joinMode: number

  /**
   * Lobby a new room is listed in, or null
   */
  public readonly lobby: Lobby | null

  /**
   * User ids to keep a slot for, or null
   */
  public readonly expectedUsers: readonly string[] | null

  /**
   * Matchmaking ticket, or null
   */
  public readonly ticket: PhotonValue | null

  /**
   * Properties of the joiner, or null
   */
  public readonly playerProperties: PhotonHashtable | null

  /**
   * Whether others hear about the joiner's properties
   */
  public readonly broadcast: boolean

  /**
   * The room options block, or null
   */
  public readonly options: RoomOptions | null

  /**
   * Actor number to come back as, or null
   */
  public readonly actorNumber: number | null

  /**
   * Cache slice to replay from, or null
   */
  public readonly cacheSliceIndex: number | null

  /**
   * Whether the join replaces an active actor
   */
  public readonly forceRejoin: boolean

  /**
   * Web flags for forwarding to a web service, or null
   */
  public readonly webFlags: number | null

  /**
   * @param roomName name of the room
   * @param joinMode one of the join modes
   * @param lobby lobby a new room is listed in, or null
   * @param expectedUsers user ids to keep a slot for, or null
   * @param ticket matchmaking ticket, or null
   * @param playerProperties properties of the joiner, or null
   * @param broadcast whether others hear about the joiner's properties
   * @param options the room options block, or null
   * @param actorNumber actor number to come back as, or null
   * @param cacheSliceIndex cache slice to replay from, or null
   * @param forceRejoin whether the join replaces an active actor
   * @param webFlags web flags for forwarding to a web service, or null
   */
  private constructor(
    roomName: string,
    joinMode: number,
    lobby: Lobby | null,
    expectedUsers: readonly string[] | null,
    ticket: PhotonValue | null,
    playerProperties: PhotonHashtable | null,
    broadcast: boolean,
    options: RoomOptions | null,
    actorNumber: number | null,
    cacheSliceIndex: number | null,
    forceRejoin: boolean,
    webFlags: number | null,
  ) {
    super()

    this.roomName = roomName
    this.joinMode = joinMode
    this.lobby = lobby
    this.expectedUsers = expectedUsers
    this.ticket = ticket
    this.playerProperties = playerProperties
    this.broadcast = broadcast
    this.options = options
    this.actorNumber = actorNumber
    this.cacheSliceIndex = cacheSliceIndex
    this.forceRejoin = forceRejoin
    this.webFlags = webFlags
  }

  /**
   * A request with every part given
   * @param roomName name of the room
   * @param joinMode one of the join modes
   * @param lobby lobby a new room is listed in, or null
   * @param expectedUsers user ids to keep a slot for, or null
   * @param ticket matchmaking ticket, or null
   * @param playerProperties properties of the joiner, or null
   * @param broadcast whether others hear about the joiner's properties
   * @param options the room options block, or null
   * @param actorNumber actor number to come back as, or null
   * @param cacheSliceIndex cache slice to replay from, or null
   * @param forceRejoin whether the join replaces an active actor
   * @param webFlags web flags for forwarding to a web service, or null
   */
  public static of(
    roomName: string,
    joinMode: number = JoinMode.DEFAULT,
    lobby: Lobby | null = null,
    expectedUsers: readonly string[] | null = null,
    ticket: PhotonValue | null = null,
    playerProperties: PhotonHashtable | null = null,
    broadcast = false,
    options: RoomOptions | null = null,
    actorNumber: number | null = null,
    cacheSliceIndex: number | null = null,
    forceRejoin = false,
    webFlags: number | null = null,
  ): JoinGameRequest {
    return new JoinGameRequest(
      roomName,
      joinMode,
      lobby,
      expectedUsers,
      ticket,
      playerProperties,
      broadcast,
      options,
      actorNumber,
      cacheSliceIndex,
      forceRejoin,
      webFlags,
    )
  }

  /**
   * The short form a client sends to a Master
   * @param roomName name of the room
   * @param joinMode one of the join modes
   * @param lobby lobby a new room is listed in, or null
   * @param expectedUsers user ids to keep a slot for, or null
   * @param ticket matchmaking ticket, or null
   */
  public static master(
    roomName: string,
    joinMode: number = JoinMode.DEFAULT,
    lobby: Lobby | null = null,
    expectedUsers: readonly string[] | null = null,
    ticket: PhotonValue | null = null,
  ): JoinGameRequest {
    return JoinGameRequest.of(roomName, joinMode, lobby, expectedUsers, ticket)
  }

  /**
   * The full form a client sends to a Game Server
   * @param roomName name of the room
   * @param options the room options block
   * @param playerProperties properties of the joiner, or null
   * @param joinMode one of the join modes
   * @param lobby lobby a new room is listed in, or null
   * @param expectedUsers user ids to keep a slot for, or null
   * @param ticket matchmaking ticket, or null
   */
  public static game(
    roomName: string,
    options: RoomOptions,
    playerProperties: PhotonHashtable | null = null,
    joinMode: number = JoinMode.DEFAULT,
    lobby: Lobby | null = null,
    expectedUsers: readonly string[] | null = null,
    ticket: PhotonValue | null = null,
  ): JoinGameRequest {
    return JoinGameRequest.of(
      roomName,
      joinMode,
      lobby,
      expectedUsers,
      ticket,
      playerProperties,
      true,
      options,
    )
  }

  /**
   * A request to take back an old seat
   * @param roomName name of the room
   */
  public static rejoin(roomName: string): JoinGameRequest {
    return JoinGameRequest.of(roomName, JoinMode.REJOIN_ONLY)
  }
}
