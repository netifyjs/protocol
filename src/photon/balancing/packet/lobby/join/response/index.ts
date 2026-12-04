import { ErrorCode } from '../../../../code/error/index.ts'
import { ReplyAdapter } from '../../../reply/index.ts'

/**
 * Says a lobby join went through, or why not
 * @class
 */
export class JoinLobbyResponse extends ReplyAdapter {
  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   */
  private constructor(returnCode: number, debugMessage: string | null) {
    super(returnCode, debugMessage)
  }

  /**
   * An answer for a client that is in the lobby now
   */
  public static success(): JoinLobbyResponse {
    return new JoinLobbyResponse(ErrorCode.OK, null)
  }

  /**
   * A lobby the server refused to open
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): JoinLobbyResponse {
    return new JoinLobbyResponse(returnCode, debugMessage)
  }
}
