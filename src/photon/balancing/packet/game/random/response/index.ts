import type { PhotonValue } from '../../../../../binary/value/index.ts'
import { ErrorCode } from '../../../../code/error/index.ts'
import { ReplyAdapter } from '../../../reply/index.ts'

/**
 * Where the room a random join found lives, or why none was found
 * @class
 */
export class JoinRandomGameResponse extends ReplyAdapter {
  /**
   * Game Server address, or null
   */
  public readonly address: string | null

  /**
   * Name of the room, or null
   */
  public readonly roomName: string | null

  /**
   * Id of the Game Server node, or null
   */
  public readonly nodeId: number | null

  /**
   * A renewed token, or null
   */
  public readonly token: PhotonValue | null

  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param address game Server address, or null
   * @param roomName name of the room, or null
   * @param nodeId id of the Game Server node, or null
   * @param token a renewed token, or null
   */
  private constructor(
    returnCode: number,
    debugMessage: string | null,
    address: string | null,
    roomName: string | null,
    nodeId: number | null,
    token: PhotonValue | null,
  ) {
    super(returnCode, debugMessage)

    this.address = address
    this.roomName = roomName
    this.nodeId = nodeId
    this.token = token
  }

  /**
   * A room that fits
   * @param address Game Server address for the client's transport
   * @param roomName name of the room
   * @param nodeId id of the Game Server node, or null
   * @param token a renewed token, or null
   */
  public static success(
    address: string,
    roomName: string,
    nodeId: number | null = null,
    token: PhotonValue | null = null,
  ): JoinRandomGameResponse {
    return new JoinRandomGameResponse(
      ErrorCode.OK,
      null,
      address,
      roomName,
      nodeId,
      token,
    )
  }

  /**
   * A search that found nothing
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): JoinRandomGameResponse {
    return new JoinRandomGameResponse(
      returnCode,
      debugMessage,
      null,
      null,
      null,
      null,
    )
  }
}
