import { ParameterTable } from '../../../binary/parameters/index.ts'
import { ReplyAdapter } from '../reply/index.ts'

/**
 * A response for an operation no format covers
 * @class
 */
export class UnknownResponse extends ReplyAdapter {
  /**
   * Operation it answers
   */
  public readonly code: number

  /**
   * Its parameters as they arrived
   */
  public readonly parameters: ParameterTable

  /**
   * @param code operation it answers
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param parameters its parameters as they arrived
   */
  private constructor(
    code: number,
    returnCode: number,
    debugMessage: string | null,
    parameters: ParameterTable,
  ) {
    super(returnCode, debugMessage)

    this.code = code
    this.parameters = parameters
  }

  /**
   * A response kept as it arrived
   * @param code operation it answers
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param parameters its parameters as they arrived
   */
  public static of(
    code: number,
    returnCode: number,
    debugMessage: string | null = null,
    parameters: ParameterTable = ParameterTable.of(),
  ): UnknownResponse {
    return new UnknownResponse(code, returnCode, debugMessage, parameters)
  }

  /**
   * A refusal for any operation code
   * @param code operation it answers
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    code: number,
    returnCode: number,
    debugMessage: string | null,
  ): UnknownResponse {
    return new UnknownResponse(
      code,
      returnCode,
      debugMessage,
      ParameterTable.of(),
    )
  }
}
