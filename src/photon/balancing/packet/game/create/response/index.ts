import type { PhotonValue } from '../../../../../binary/value/index.ts'
import { ErrorCode } from '../../../../code/error/index.ts'
import type { RoomEntry } from '../../../../entity/entry/index.ts'
import { ReplyAdapter } from '../../../reply/index.ts'

/**
 * Where a new room lives, the room itself, or why it could not be made
 * @class
 */
export class CreateGameResponse extends ReplyAdapter {
  /**
   * Game Server address a Master answers with, or null
   */
  public readonly address: string | null

  /**
   * Name of the room, or null
   */
  public readonly roomName: string | null

  /**
   * A renewed token, or null
   */
  public readonly token: PhotonValue | null

  /**
   * Id of the Game Server node, or null
   */
  public readonly nodeId: number | null

  /**
   * Room state a Game Server answers with, or null
   */
  public readonly entry: RoomEntry | null

  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param address Game Server address a Master answers with, or null
   * @param roomName name of the room, or null
   * @param token a renewed token, or null
   * @param nodeId id of the Game Server node, or null
   * @param entry room state a Game Server answers with, or null
   */
  private constructor(
    returnCode: number,
    debugMessage: string | null,
    address: string | null,
    roomName: string | null,
    token: PhotonValue | null,
    nodeId: number | null,
    entry: RoomEntry | null,
  ) {
    super(returnCode, debugMessage)

    this.address = address
    this.roomName = roomName
    this.token = token
    this.nodeId = nodeId
    this.entry = entry
  }

  /**
   * What a Master answers
   * @param address Game Server address for the client's transport
   * @param roomName name of the room, or null
   * @param token a renewed token, or null
   * @param nodeId id of the Game Server node, or null
   */
  public static master(
    address: string,
    roomName: string | null = null,
    token: PhotonValue | null = null,
    nodeId: number | null = null,
  ): CreateGameResponse {
    return new CreateGameResponse(
      ErrorCode.OK,
      null,
      address,
      roomName,
      token,
      nodeId,
      null,
    )
  }

  /**
   * What a Game Server answers
   * @param entry the room as the creator finds it
   */
  public static game(entry: RoomEntry): CreateGameResponse {
    return new CreateGameResponse(
      ErrorCode.OK,
      null,
      null,
      null,
      null,
      null,
      entry,
    )
  }

  /**
   * A room the server refused to make
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): CreateGameResponse {
    return new CreateGameResponse(
      returnCode,
      debugMessage,
      null,
      null,
      null,
      null,
      null,
    )
  }
}
