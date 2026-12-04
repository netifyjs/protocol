import type { Reply } from '../../balancing/packet/reply/index.ts'

/**
 * An operation a server refused
 * @class
 */
export class OperationFailure extends Error {
  /**
   * Error code of the answer
   */
  public readonly returnCode: number

  /**
   * What went wrong in the server's words, or null
   */
  public readonly debugMessage: string | null

  /**
   * @param returnCode error code of the answer
   * @param debugMessage what went wrong in the server's words, or null
   */
  private constructor(returnCode: number, debugMessage: string | null) {
    super('Operation failed')

    this.name = 'OperationFailure'
    this.returnCode = returnCode
    this.debugMessage = debugMessage
  }

  /**
   * The failure an answer reports
   * @param reply what the server answered
   */
  public static of(reply: Reply): OperationFailure {
    return new OperationFailure(reply.returnCode, reply.debugMessage)
  }
}
