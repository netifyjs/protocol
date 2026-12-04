import { ParameterTable } from '../parameters/index.ts'

/**
 * Something the server tells a client about
 * @class
 */
export class EventData {
  /**
   * Parameter code that holds the sender's actor number
   */
  public static readonly senderKey: number = 254

  /**
   * Parameter code that holds a custom event's content
   */
  public static readonly customDataKey: number = 245

  /**
   * Which event it is
   */
  public readonly code: number

  /**
   * What it carries
   */
  public readonly parameters: ParameterTable

  /**
   * @param code which event it is
   * @param parameters what it carries
   */
  private constructor(code: number, parameters: ParameterTable) {
    this.code = code
    this.parameters = parameters
  }

  /**
   * An event
   * @param code which event it is
   * @param parameters what it carries
   */
  public static of(
    code: number,
    parameters: ParameterTable = ParameterTable.of(),
  ): EventData {
    return new EventData(code, parameters)
  }
}
