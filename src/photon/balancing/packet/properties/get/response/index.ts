import type { PhotonHashtable } from '../../../../../binary/hashtable/index.ts'
import { ErrorCode } from '../../../../code/error/index.ts'
import { ReplyAdapter } from '../../../reply/index.ts'

/**
 * The properties that were asked for
 * @class
 */
export class GetPropertiesResponse extends ReplyAdapter {
  /**
   * Properties by actor number, or null
   */
  public readonly actorProperties: PhotonHashtable | null

  /**
   * Room properties, or null
   */
  public readonly gameProperties: PhotonHashtable | null

  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param actorProperties properties by actor number, or null
   * @param gameProperties room properties, or null
   */
  private constructor(
    returnCode: number,
    debugMessage: string | null,
    actorProperties: PhotonHashtable | null,
    gameProperties: PhotonHashtable | null,
  ) {
    super(returnCode, debugMessage)

    this.actorProperties = actorProperties
    this.gameProperties = gameProperties
  }

  /**
   * An answer with the properties found
   * @param actorProperties properties by actor number, or null
   * @param gameProperties room properties, or null
   */
  public static success(
    actorProperties: PhotonHashtable | null,
    gameProperties: PhotonHashtable | null,
  ): GetPropertiesResponse {
    return new GetPropertiesResponse(
      ErrorCode.OK,
      null,
      actorProperties,
      gameProperties,
    )
  }

  /**
   * A query the server refused
   * @param returnCode error code
   * @param debugMessage what went wrong in words, or null
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): GetPropertiesResponse {
    return new GetPropertiesResponse(returnCode, debugMessage, null, null)
  }
}
