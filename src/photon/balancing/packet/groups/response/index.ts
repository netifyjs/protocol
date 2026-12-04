import { ErrorCode } from '../../../code/error/index.ts'
import { ReplyAdapter } from '../../reply/index.ts'

/**
 * Says why a group change was refused
 * @class
 */
export class ChangeGroupsResponse extends ReplyAdapter {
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
  public static success(): ChangeGroupsResponse {
    return new ChangeGroupsResponse(ErrorCode.OK, null)
  }

  /**
   * A group change the server refused
   * @param returnCode error code
   * @param debugMessage what went wrong in words, or null
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): ChangeGroupsResponse {
    return new ChangeGroupsResponse(returnCode, debugMessage)
  }
}
