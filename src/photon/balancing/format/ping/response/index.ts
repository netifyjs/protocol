/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { PingResponse } from '../../../packet/ping/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'

/**
 * The answer to a ping
 * @class
 */
export class PingResponseFormat implements BalancingFormat<PingResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.PING

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<PingResponse> = PingResponse

  /**
   * Reads the return code alone
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): PingResponse {
    if (reader.failed) {
      return PingResponse.failure(reader.returnCode, reader.debugMessage)
    }

    return PingResponse.success()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
