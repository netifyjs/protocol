import { ErrorCode } from '../../../../code/error/index.ts'
import { ReplyAdapter } from '../../../reply/index.ts'

/**
 * Says whether a property change applied
 * @class
 */
export class SetPropertiesResponse extends ReplyAdapter {
  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   */
  private constructor(returnCode: number, debugMessage: string | null) {
    super(returnCode, debugMessage)
  }

  /**
   * An answer to a change that applied
   */
  public static success(): SetPropertiesResponse {
    return new SetPropertiesResponse(ErrorCode.OK, null)
  }

  /**
   * A property change the server refused
   * @param returnCode error code
   * @param debugMessage what went wrong in words, or null
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): SetPropertiesResponse {
    return new SetPropertiesResponse(returnCode, debugMessage)
  }
}
