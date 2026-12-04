import { ErrorMessage } from '../../../../code/message/index.ts'
import { ErrorCode } from '../../../../code/error/index.ts'
import { ReplyAdapter } from '../../../reply/index.ts'

/**
 * Says a lobby leave went through, or why not
 * @class
 */
export class LeaveLobbyResponse extends ReplyAdapter {
  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   */
  private constructor(returnCode: number, debugMessage: string | null) {
    super(returnCode, debugMessage)
  }

  /**
   * An answer for a client that is out of the lobby now
   */
  public static success(): LeaveLobbyResponse {
    return new LeaveLobbyResponse(ErrorCode.OK, null)
  }

  /**
   * An answer for a client that was in no lobby
   */
  public static notJoined(): LeaveLobbyResponse {
    return new LeaveLobbyResponse(ErrorCode.OK, ErrorMessage.LOBBY_NOT_JOINED)
  }

  /**
   * A leave the server refused
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): LeaveLobbyResponse {
    return new LeaveLobbyResponse(returnCode, debugMessage)
  }
}
