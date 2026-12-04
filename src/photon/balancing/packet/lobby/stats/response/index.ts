import type { LobbyStat } from '../../../../entity/stat/index.ts'
import { ErrorCode } from '../../../../code/error/index.ts'
import { ReplyAdapter } from '../../../reply/index.ts'

/**
 * Player and room counts per lobby, or why not
 * @class
 */
export class GetLobbyStatsResponse extends ReplyAdapter {
  /**
   * One entry per lobby
   */
  public readonly stats: readonly LobbyStat[]

  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param stats one entry per lobby
   */
  private constructor(
    returnCode: number,
    debugMessage: string | null,
    stats: readonly LobbyStat[],
  ) {
    super(returnCode, debugMessage)

    this.stats = stats
  }

  /**
   * Counts for some lobbies
   * @param stats one entry per lobby
   */
  public static success(stats: readonly LobbyStat[]): GetLobbyStatsResponse {
    return new GetLobbyStatsResponse(ErrorCode.OK, null, stats)
  }

  /**
   * Counts the server refused to give
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): GetLobbyStatsResponse {
    return new GetLobbyStatsResponse(returnCode, debugMessage, [])
  }
}
