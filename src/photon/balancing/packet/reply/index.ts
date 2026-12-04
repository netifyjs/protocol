import { ErrorCode } from '../../code/error/index.ts'
import { type Packet, PacketAdapter } from '../adapter/index.ts'

/**
 * The answer to an operation
 */
export type Reply = Packet & {
  /**
   * Zero for success, anything else is an error code
   */
  readonly returnCode: number

  /**
   * What went wrong in words, or null
   */
  readonly debugMessage: string | null
}

/**
 * Keeps the return code and message every response has
 * @class
 */
export abstract class ReplyAdapter extends PacketAdapter implements Reply {
  /**
   * Zero for success, anything else is an error code
   */
  public readonly returnCode: number

  /**
   * What went wrong in words, or null
   */
  public readonly debugMessage: string | null

  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   */
  protected constructor(returnCode: number, debugMessage: string | null) {
    super()

    this.returnCode = returnCode
    this.debugMessage = debugMessage
  }

  /**
   * Whether the operation worked
   */
  public get succeeded(): boolean {
    return this.returnCode === ErrorCode.OK
  }

  /**
   * Sends the answer the way its request came in
   * @param request what's being answered
   */
  public to(request: Packet): this {
    return this.via(request.travel.reply())
  }
}
