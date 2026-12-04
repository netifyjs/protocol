import { ErrorCode } from '../../../code/error/index.ts'
import { ReplyAdapter } from '../../reply/index.ts'

/**
 * Says the peer is out of the room
 * @class
 */
export class LeaveResponse extends ReplyAdapter {
  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   */
  private constructor(returnCode: number, debugMessage: string | null) {
    super(returnCode, debugMessage)
  }

  /**
   * An answer to a leave
   */
  public static success(): LeaveResponse {
    return new LeaveResponse(ErrorCode.OK, null)
  }

  /**
   * A leave the server refused
   * @param returnCode error code
   * @param debugMessage what went wrong in words, or null
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): LeaveResponse {
    return new LeaveResponse(returnCode, debugMessage)
  }
}
