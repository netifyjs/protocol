import type { PhotonValue } from '../../../../binary/value/index.ts'
import { ErrorCode } from '../../../code/error/index.ts'
import { ReplyAdapter } from '../../reply/index.ts'

/**
 * What a web service answered, or why the call failed
 * @class
 */
export class WebRpcResponse extends ReplyAdapter {
  /**
   * Path of the call, or null
   */
  public readonly uriPath: string | null

  /**
   * Result code of the web service, or null
   */
  public readonly resultCode: number | null

  /**
   * What the web service returned, or null
   */
  public readonly parameters: PhotonValue | null

  /**
   * Result of the web service in words, or null
   */
  public readonly message: string | null

  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param uriPath path of the call, or null
   * @param resultCode result code of the web service, or null
   * @param parameters what the web service returned, or null
   * @param message result of the web service in words, or null
   */
  private constructor(
    returnCode: number,
    debugMessage: string | null,
    uriPath: string | null,
    resultCode: number | null,
    parameters: PhotonValue | null,
    message: string | null,
  ) {
    super(returnCode, debugMessage)

    this.uriPath = uriPath
    this.resultCode = resultCode
    this.parameters = parameters
    this.message = message
  }

  /**
   * An answer from the web service
   * @param uriPath path of the call, or null
   * @param resultCode result code of the web service, or null
   * @param parameters what the web service returned, or null
   * @param message result of the web service in words, or null
   */
  public static success(
    uriPath: string | null,
    resultCode: number | null,
    parameters: PhotonValue | null = null,
    message: string | null = null,
  ): WebRpcResponse {
    return new WebRpcResponse(
      ErrorCode.OK,
      null,
      uriPath,
      resultCode,
      parameters,
      message,
    )
  }

  /**
   * A call the server could not make
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): WebRpcResponse {
    return new WebRpcResponse(returnCode, debugMessage, null, null, null, null)
  }
}
