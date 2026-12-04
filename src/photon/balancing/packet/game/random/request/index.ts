import type { PhotonValue } from '../../../../../binary/value/index.ts'
import type { PhotonHashtable } from '../../../../../binary/hashtable/index.ts'
import type { Lobby } from '../../../../entity/lobby/index.ts'
import { JoinMode } from '../../../../code/join/index.ts'
import { MatchmakingMode } from '../../../../code/matchmaking/index.ts'
import { PacketAdapter } from '../../../adapter/index.ts'

/**
 * Asks a Master for any room that fits
 * @class
 */
export class JoinRandomGameRequest extends PacketAdapter {
  /**
   * Properties a room must have, or null
   */
  public readonly gameProperties: PhotonHashtable | null

  /**
   * How to pick among rooms that fit
   */
  public readonly matchmakingMode: number

  /**
   * Lobby to search, or null
   */
  public readonly lobby: Lobby | null

  /**
   * Filter for a SQL lobby, or null
   */
  public readonly sqlFilter: string | null

  /**
   * User ids to keep a slot for, or null
   */
  public readonly expectedUsers: readonly string[] | null

  /**
   * Matchmaking ticket, or null
   */
  public readonly ticket: PhotonValue | null

  /**
   * Whether the same room may come back again, or null
   */
  public readonly allowRepeats: boolean | null

  /**
   * What to do about a missing room
   */
  public readonly joinMode: number

  /**
   * Name for a room made on the spot, or null
   */
  public readonly roomName: string | null

  /**
   * Create options a JavaScript client sends, or null
   */
  public readonly properties: PhotonHashtable | null

  /**
   * @param gameProperties properties a room must have, or null
   * @param matchmakingMode how to pick among rooms that fit
   * @param lobby lobby to search, or null
   * @param sqlFilter filter for a SQL lobby, or null
   * @param expectedUsers user ids to keep a slot for, or null
   * @param ticket matchmaking ticket, or null
   * @param allowRepeats whether the same room may come back again, or null
   * @param joinMode what to do about a missing room
   * @param roomName name for a room made on the spot, or null
   * @param properties create options a JavaScript client sends, or null
   */
  private constructor(
    gameProperties: PhotonHashtable | null,
    matchmakingMode: number,
    lobby: Lobby | null,
    sqlFilter: string | null,
    expectedUsers: readonly string[] | null,
    ticket: PhotonValue | null,
    allowRepeats: boolean | null,
    joinMode: number,
    roomName: string | null,
    properties: PhotonHashtable | null,
  ) {
    super()

    this.gameProperties = gameProperties
    this.matchmakingMode = matchmakingMode
    this.lobby = lobby
    this.sqlFilter = sqlFilter
    this.expectedUsers = expectedUsers
    this.ticket = ticket
    this.allowRepeats = allowRepeats
    this.joinMode = joinMode
    this.roomName = roomName
    this.properties = properties
  }

  /**
   * A request with every part given
   * @param gameProperties properties a room must have, or null
   * @param matchmakingMode how to pick among rooms that fit
   * @param lobby lobby to search, or null
   * @param sqlFilter filter for a SQL lobby, or null
   * @param expectedUsers user ids to keep a slot for, or null
   * @param ticket matchmaking ticket, or null
   * @param allowRepeats whether the same room may come back again, or null
   * @param joinMode what to do about a missing room
   * @param roomName name for a room made on the spot, or null
   * @param properties create options a JavaScript client sends, or null
   */
  public static of(
    gameProperties: PhotonHashtable | null = null,
    matchmakingMode: number = MatchmakingMode.FILL_ROOM,
    lobby: Lobby | null = null,
    sqlFilter: string | null = null,
    expectedUsers: readonly string[] | null = null,
    ticket: PhotonValue | null = null,
    allowRepeats: boolean | null = null,
    joinMode: number = JoinMode.DEFAULT,
    roomName: string | null = null,
    properties: PhotonHashtable | null = null,
  ): JoinRandomGameRequest {
    return new JoinRandomGameRequest(
      gameProperties,
      matchmakingMode,
      lobby,
      sqlFilter,
      expectedUsers,
      ticket,
      allowRepeats,
      joinMode,
      roomName,
      properties,
    )
  }

  /**
   * A request that makes a room if none fits
   * @param roomName name for a room made on the spot, or null
   * @param gameProperties properties a room must have, or null
   * @param matchmakingMode how to pick among rooms that fit
   * @param lobby lobby to search, or null
   * @param sqlFilter filter for a SQL lobby, or null
   * @param expectedUsers user ids to keep a slot for, or null
   * @param ticket matchmaking ticket, or null
   */
  public static orCreate(
    roomName: string | null,
    gameProperties: PhotonHashtable | null = null,
    matchmakingMode: number = MatchmakingMode.FILL_ROOM,
    lobby: Lobby | null = null,
    sqlFilter: string | null = null,
    expectedUsers: readonly string[] | null = null,
    ticket: PhotonValue | null = null,
  ): JoinRandomGameRequest {
    return new JoinRandomGameRequest(
      gameProperties,
      matchmakingMode,
      lobby,
      sqlFilter,
      expectedUsers,
      ticket,
      true,
      JoinMode.CREATE_IF_NOT_EXISTS,
      roomName,
      null,
    )
  }
}
