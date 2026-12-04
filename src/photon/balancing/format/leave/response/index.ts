/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { LeaveResponse } from '../../../packet/leave/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'

/**
 * The answer to a leave
 * @class
 */
export class LeaveResponseFormat implements BalancingFormat<LeaveResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.LEAVE

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<LeaveResponse> = LeaveResponse

  /**
   * Reads the return code alone
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): LeaveResponse {
    if (reader.failed) {
      return LeaveResponse.failure(reader.returnCode, reader.debugMessage)
    }

    return LeaveResponse.success()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
