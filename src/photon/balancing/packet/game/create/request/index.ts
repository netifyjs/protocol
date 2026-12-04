import type { PhotonHashtable } from '../../../../../binary/hashtable/index.ts'
import type { PhotonValue } from '../../../../../binary/value/index.ts'
import type { Lobby } from '../../../../entity/lobby/index.ts'
import type { RoomOptions } from '../../../../entity/options/index.ts'
import { PacketAdapter } from '../../../adapter/index.ts'

/**
 * Asks for a new room
 * @class
 */
export class CreateGameRequest extends PacketAdapter {
  /**
   * Name for the room, or null
   */
  public readonly roomName: string | null

  /**
   * Lobby the room is listed in, or null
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
   * Properties of the creator, or null
   */
  public readonly playerProperties: PhotonHashtable | null

  /**
   * Whether others hear about the creator's properties
   */
  public readonly broadcast: boolean

  /**
   * The room options block, or null
   */
  public readonly options: RoomOptions | null

  /**
   * Web flags for forwarding to a web service, or null
   */
  public readonly webFlags: number | null

  /**
   * @param roomName name for the room, or null
   * @param lobby lobby the room is listed in, or null
   * @param expectedUsers user ids to keep a slot for, or null
   * @param ticket matchmaking ticket, or null
   * @param playerProperties properties of the creator, or null
   * @param broadcast whether others hear about the creator's properties
   * @param options the room options block, or null
   * @param webFlags web flags for forwarding to a web service, or null
   */
  private constructor(
    roomName: string | null,
    lobby: Lobby | null,
    expectedUsers: readonly string[] | null,
    ticket: PhotonValue | null,
    playerProperties: PhotonHashtable | null,
    broadcast: boolean,
    options: RoomOptions | null,
    webFlags: number | null,
  ) {
    super()

    this.roomName = roomName
    this.lobby = lobby
    this.expectedUsers = expectedUsers
    this.ticket = ticket
    this.playerProperties = playerProperties
    this.broadcast = broadcast
    this.options = options
    this.webFlags = webFlags
  }

  /**
   * A request with every part given
   * @param roomName name for the room, or null
   * @param lobby lobby the room is listed in, or null
   * @param expectedUsers user ids to keep a slot for, or null
   * @param ticket matchmaking ticket, or null
   * @param playerProperties properties of the creator, or null
   * @param broadcast whether others hear about the creator's properties
   * @param options the room options block, or null
   * @param webFlags web flags for forwarding to a web service, or null
   */
  public static of(
    roomName: string | null,
    lobby: Lobby | null = null,
    expectedUsers: readonly string[] | null = null,
    ticket: PhotonValue | null = null,
    playerProperties: PhotonHashtable | null = null,
    broadcast = false,
    options: RoomOptions | null = null,
    webFlags: number | null = null,
  ): CreateGameRequest {
    return new CreateGameRequest(
      roomName,
      lobby,
      expectedUsers,
      ticket,
      playerProperties,
      broadcast,
      options,
      webFlags,
    )
  }

  /**
   * The short form a client sends to a Master
   * @param roomName name for the room, or null
   * @param lobby lobby the room is listed in, or null
   * @param expectedUsers user ids to keep a slot for, or null
   * @param ticket matchmaking ticket, or null
   */
  public static master(
    roomName: string | null,
    lobby: Lobby | null = null,
    expectedUsers: readonly string[] | null = null,
    ticket: PhotonValue | null = null,
  ): CreateGameRequest {
    return CreateGameRequest.of(roomName, lobby, expectedUsers, ticket)
  }

  /**
   * The full form a client sends to a Game Server
   * @param roomName name the Master answered with
   * @param options the room options block
   * @param playerProperties properties of the creator, or null
   * @param lobby lobby the room is listed in, or null
   * @param expectedUsers user ids to keep a slot for, or null
   * @param ticket matchmaking ticket, or null
   */
  public static game(
    roomName: string,
    options: RoomOptions,
    playerProperties: PhotonHashtable | null = null,
    lobby: Lobby | null = null,
    expectedUsers: readonly string[] | null = null,
    ticket: PhotonValue | null = null,
  ): CreateGameRequest {
    return CreateGameRequest.of(
      roomName,
      lobby,
      expectedUsers,
      ticket,
      playerProperties,
      true,
      options,
    )
  }
}
