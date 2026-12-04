import { ErrorCode } from '../../balancing/code/error/index.ts'

/**
 * Why a WebRPC call failed, as its response carries it
 * @class
 */
export class WebRpcFault extends Error {
  /**
   * Return code of the response
   */
  public readonly code: number

  /**
   * @param code return code of the response
   * @param message debug message of the response
   * @param cause what was thrown underneath
   */
  private constructor(code: number, message: string, cause?: unknown) {
    super(message, { cause })

    this.name = 'WebRpcFault'
    this.code = code
  }

  /**
   * A web service that gave no usable answer
   * @param message what went wrong in words
   */
  public static failed(message: string): WebRpcFault {
    return new WebRpcFault(ErrorCode.EXTERNAL_HTTP_CALL_FAILED, message)
  }

  /**
   * A service that threw while it ran a call
   * @param cause what was thrown
   */
  public static thrown(cause: unknown): WebRpcFault {
    if (cause instanceof WebRpcFault) return cause

    const text = cause instanceof Error ? cause.message : String(cause)
    return new WebRpcFault(
      ErrorCode.EXTERNAL_HTTP_CALL_FAILED,
      `Exception during RPC request handling. Exception Msg:${text}`,
      cause,
    )
  }

  /**
   * Anything thrown, as the failure a client is sent
   * @param cause what was thrown
   */
  public static from(cause: unknown): WebRpcFault {
    if (cause instanceof WebRpcFault) return cause

    return new WebRpcFault(
      ErrorCode.INTERNAL_SERVER_ERROR,
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}
