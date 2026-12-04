/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { RaiseEventResponse } from '../../../packet/raise/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'

/**
 * The answer to a raised event
 * @class
 */
export class RaiseEventResponseFormat implements BalancingFormat<RaiseEventResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.RAISE_EVENT

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<RaiseEventResponse> = RaiseEventResponse

  /**
   * Reads the return code alone
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): RaiseEventResponse {
    if (reader.failed) {
      return RaiseEventResponse.failure(reader.returnCode, reader.debugMessage)
    }

    return RaiseEventResponse.success()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
