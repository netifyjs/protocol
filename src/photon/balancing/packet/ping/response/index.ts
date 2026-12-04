import { ErrorCode } from '../../../code/error/index.ts'
import { ReplyAdapter } from '../../reply/index.ts'

/**
 * A Game Server's sign of life
 * @class
 */
export class PingResponse extends ReplyAdapter {
  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   */
  private constructor(returnCode: number, debugMessage: string | null) {
    super(returnCode, debugMessage)
  }

  /**
   * An answer to a ping
   */
  public static success(): PingResponse {
    return new PingResponse(ErrorCode.OK, null)
  }

  /**
   * A ping the server refused
   * @param returnCode error code
   * @param debugMessage what went wrong in words, or null
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): PingResponse {
    return new PingResponse(returnCode, debugMessage)
  }
}
