import type { PhotonHashtable } from '../../../../../binary/hashtable/index.ts'
import { ErrorCode } from '../../../../code/error/index.ts'
import { ReplyAdapter } from '../../../reply/index.ts'

/**
 * The rooms that pass a filter, or why not
 * @class
 */
export class GetGameListResponse extends ReplyAdapter {
  /**
   * Room properties by room name, or null
   */
  public readonly games: PhotonHashtable | null

  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param games room properties by room name, or null
   */
  private constructor(
    returnCode: number,
    debugMessage: string | null,
    games: PhotonHashtable | null,
  ) {
    super(returnCode, debugMessage)

    this.games = games
  }

  /**
   * A list of rooms
   * @param games room properties by room name
   */
  public static success(games: PhotonHashtable): GetGameListResponse {
    return new GetGameListResponse(ErrorCode.OK, null, games)
  }

  /**
   * A list the server refused to give
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): GetGameListResponse {
    return new GetGameListResponse(returnCode, debugMessage, null)
  }
}
