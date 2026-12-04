import { ErrorCode } from '../../../../code/error/index.ts'
import { ReplyAdapter } from '../../../reply/index.ts'

/**
 * Where a room lives, or why the server would not say
 * @class
 */
export class DebugGameResponse extends ReplyAdapter {
  /**
   * Game Server address, or null
   */
  public readonly address: string | null

  /**
   * Id of the Game Server node, or null
   */
  public readonly nodeId: number | null

  /**
   * What the server knows about the room, or null
   */
  public readonly info: string | null

  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param address game Server address, or null
   * @param nodeId id of the Game Server node, or null
   * @param info what the server knows about the room, or null
   */
  private constructor(
    returnCode: number,
    debugMessage: string | null,
    address: string | null,
    nodeId: number | null,
    info: string | null,
  ) {
    super(returnCode, debugMessage)

    this.address = address
    this.nodeId = nodeId
    this.info = info
  }

  /**
   * An answer about one room
   * @param address Game Server address, or null
   * @param nodeId id of the Game Server node, or null
   * @param info what the server knows about the room, or null
   */
  public static success(
    address: string | null,
    nodeId: number | null = null,
    info: string | null = null,
  ): DebugGameResponse {
    return new DebugGameResponse(ErrorCode.OK, null, address, nodeId, info)
  }

  /**
   * A lookup the server refused
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): DebugGameResponse {
    return new DebugGameResponse(returnCode, debugMessage, null, null, null)
  }
}
