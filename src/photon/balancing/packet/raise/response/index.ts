import { ErrorCode } from '../../../code/error/index.ts'
import { ReplyAdapter } from '../../reply/index.ts'

/**
 * Confirms a cache removal, or says why an event was refused
 * @class
 */
export class RaiseEventResponse extends ReplyAdapter {
  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   */
  private constructor(returnCode: number, debugMessage: string | null) {
    super(returnCode, debugMessage)
  }

  /**
   * An answer to a cache removal
   */
  public static success(): RaiseEventResponse {
    return new RaiseEventResponse(ErrorCode.OK, null)
  }

  /**
   * An event the server refused
   * @param returnCode error code
   * @param debugMessage what went wrong in words, or null
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): RaiseEventResponse {
    return new RaiseEventResponse(returnCode, debugMessage)
  }
}
