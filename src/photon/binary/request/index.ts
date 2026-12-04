import { ParameterTable } from '../parameters/index.ts'

/**
 * An operation a client asks the server to run
 * @class
 */
export class OperationRequest {
  /**
   * Which operation it is
   */
  public readonly code: number

  /**
   * What it was called with
   */
  public readonly parameters: ParameterTable

  /**
   * @param code which operation it is
   * @param parameters what it was called with
   */
  private constructor(code: number, parameters: ParameterTable) {
    this.code = code
    this.parameters = parameters
  }

  /**
   * A request for one operation
   * @param code which operation it is
   * @param parameters what it's called with
   */
  public static of(
    code: number,
    parameters: ParameterTable = ParameterTable.of(),
  ): OperationRequest {
    return new OperationRequest(code, parameters)
  }
}
