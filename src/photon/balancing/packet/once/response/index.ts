import type { Grant } from '../../../entity/grant/index.ts'
import { ErrorCode } from '../../../code/error/index.ts'
import { ReplyAdapter } from '../../reply/index.ts'

/**
 * What a server hands back after an authenticate once, or why it refused
 * @class
 */
export class AuthenticateOnceResponse extends ReplyAdapter {
  /**
   * What the server handed back, or null
   */
  public readonly grant: Grant | null

  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param grant what the server handed back, or null
   */
  private constructor(
    returnCode: number,
    debugMessage: string | null,
    grant: Grant | null,
  ) {
    super(returnCode, debugMessage)

    this.grant = grant
  }

  /**
   * An answer that lets the client in
   * @param grant what the server hands back
   */
  public static success(grant: Grant): AuthenticateOnceResponse {
    return new AuthenticateOnceResponse(ErrorCode.OK, null, grant)
  }

  /**
   * An answer that turns the client away
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): AuthenticateOnceResponse {
    return new AuthenticateOnceResponse(returnCode, debugMessage, null)
  }
}
