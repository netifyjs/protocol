import { ParameterTable } from '../parameters/index.ts'

/**
 * The server's answer to an operation request
 * @class
 */
export class OperationResponse {
  /**
   * Which operation it answers
   */
  public readonly code: number

  /**
   * Zero for success, anything else is an error code
   */
  public readonly returnCode: number

  /**
   * What went wrong in words, or null
   */
  public readonly debugMessage: string | null

  /**
   * What the operation returned
   */
  public readonly parameters: ParameterTable

  /**
   * @param code which operation it answers
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param parameters what the operation returned
   */
  private constructor(
    code: number,
    returnCode: number,
    debugMessage: string | null,
    parameters: ParameterTable,
  ) {
    this.code = code
    this.returnCode = returnCode
    this.debugMessage = debugMessage
    this.parameters = parameters
  }

  /**
   * An answer with any return code
   * @param code which operation it answers
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param parameters what the operation returned
   */
  public static of(
    code: number,
    returnCode: number,
    debugMessage: string | null = null,
    parameters: ParameterTable = ParameterTable.of(),
  ): OperationResponse {
    return new OperationResponse(code, returnCode, debugMessage, parameters)
  }

  /**
   * An answer that says the operation worked
   * @param code which operation it answers
   * @param parameters what the operation returned
   */
  public static success(
    code: number,
    parameters: ParameterTable = ParameterTable.of(),
  ): OperationResponse {
    return new OperationResponse(code, 0, null, parameters)
  }

  /**
   * An answer that says the operation failed
   * @param code which operation it answers
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    code: number,
    returnCode: number,
    debugMessage: string,
  ): OperationResponse {
    return new OperationResponse(
      code,
      returnCode,
      debugMessage,
      ParameterTable.of(),
    )
  }
}
