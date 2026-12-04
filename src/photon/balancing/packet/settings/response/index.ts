import { ErrorCode } from '../../../code/error/index.ts'
import { ReplyAdapter } from '../../reply/index.ts'

/**
 * Says a settings change went through, or why not
 * @class
 */
export class ServerSettingsResponse extends ReplyAdapter {
  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   */
  private constructor(returnCode: number, debugMessage: string | null) {
    super(returnCode, debugMessage)
  }

  /**
   * An answer for settings that took effect
   */
  public static success(): ServerSettingsResponse {
    return new ServerSettingsResponse(ErrorCode.OK, null)
  }

  /**
   * Settings the server refused
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): ServerSettingsResponse {
    return new ServerSettingsResponse(returnCode, debugMessage)
  }
}
