import { ErrorCode } from '../../balancing/code/error/index.ts'
import { ErrorMessages } from '../../balancing/code/message/index.ts'

/**
 * Why an operation is refused, as its response carries it
 * @class
 */
export class Fault {
  /**
   * Return code of the response
   */
  public readonly code: number

  /**
   * Debug message of the response
   */
  public readonly message: string

  /**
   * @param code return code of the response
   * @param message debug message of the response
   */
  private constructor(code: number, message: string) {
    this.code = code
    this.message = message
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
  ): Fault {
    return new Fault(code, ErrorMessages.format(template, ...values))
  }

  /**
   * A request the server can't make sense of
   * @param template message with numbered placeholders
   * @param values what fills the placeholders
   */
  public static invalid(
    template: string,
    ...values: readonly (string | number)[]
  ): Fault {
    return Fault.of(ErrorCode.OPERATION_INVALID, template, ...values)
  }

  /**
   * A request that isn't allowed right now
   * @param template message with numbered placeholders
   * @param values what fills the placeholders
   */
  public static denied(
    template: string,
    ...values: readonly (string | number)[]
  ): Fault {
    return Fault.of(ErrorCode.OPERATION_DENIED, template, ...values)
  }

  /**
   * Something went wrong inside the server
   * @param template message with numbered placeholders
   * @param values what fills the placeholders
   */
  public static internal(
    template: string,
    ...values: readonly (string | number)[]
  ): Fault {
    return Fault.of(ErrorCode.INTERNAL_SERVER_ERROR, template, ...values)
  }
}
