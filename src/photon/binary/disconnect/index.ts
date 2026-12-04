import { ParameterTable } from '../parameters/index.ts'

/**
 * The server's reason for closing a connection
 * @class
 */
export class DisconnectMessage {
  /**
   * Why the connection closes
   */
  public readonly code: number

  /**
   * The reason in words, or null
   */
  public readonly debugMessage: string | null

  /**
   * Anything else the server attached
   */
  public readonly parameters: ParameterTable

  /**
   * @param code why the connection closes
   * @param debugMessage the reason in words, or null
   * @param parameters anything else the server attached
   */
  private constructor(
    code: number,
    debugMessage: string | null,
    parameters: ParameterTable,
  ) {
    this.code = code
    this.debugMessage = debugMessage
    this.parameters = parameters
  }

  /**
   * A reason for closing
   * @param code why the connection closes
   * @param debugMessage the reason in words, or null
   * @param parameters anything else to attach
   */
  public static of(
    code: number,
    debugMessage: string | null = null,
    parameters: ParameterTable = ParameterTable.of(),
  ): DisconnectMessage {
    return new DisconnectMessage(code, debugMessage, parameters)
  }
}
