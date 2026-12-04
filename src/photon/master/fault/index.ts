import { ErrorCode } from '../../balancing/code/error/index.ts'
import { ErrorMessages } from '../../balancing/code/message/index.ts'
import { WebRpcFault } from '../../rpc/fault/index.ts'

/**
 * Why the Master refuses an operation, as its response carries it
 * @class
 */
export class MasterFault extends Error {
  /**
   * Return code of the response
   */
  public readonly code: number

  /**
   * @param code return code of the response
   * @param message debug message of the response
   */
  private constructor(code: number, message: string) {
    super(message)

    this.name = 'MasterFault'
    this.code = code
  }

  /**
   * A refusal with any code
   * @param code return code of the response
   * @param template message with numbered placeholders
   * @param values what fills the placeholders
   */
  public static of(
    code: number,
    template: string,
    ...values: readonly (string | number)[]
  ): MasterFault {
    return new MasterFault(code, ErrorMessages.format(template, ...values))
  }

  /**
   * A request the server can't make sense of
   * @param template message with numbered placeholders
   * @param values what fills the placeholders
   */
  public static invalid(
    template: string,
    ...values: readonly (string | number)[]
  ): MasterFault {
    return MasterFault.of(ErrorCode.OPERATION_INVALID, template, ...values)
  }

  /**
   * A request that isn't allowed right now
   * @param template message with numbered placeholders
   * @param values what fills the placeholders
   */
  public static denied(
    template: string,
    ...values: readonly (string | number)[]
  ): MasterFault {
    return MasterFault.of(ErrorCode.OPERATION_DENIED, template, ...values)
  }

  /**
   * Something broke inside the server
   * @param message what broke
   */
  public static internal(message: string): MasterFault {
    return new MasterFault(ErrorCode.INTERNAL_SERVER_ERROR, message)
  }

  /**
   * Anything thrown, as the refusal a client is sent
   * @param cause what was thrown
   */
  public static from(cause: unknown): MasterFault {
    if (cause instanceof MasterFault) return cause
    if (cause instanceof WebRpcFault) {
      return new MasterFault(cause.code, cause.message)
    }

    return MasterFault.internal(
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}
