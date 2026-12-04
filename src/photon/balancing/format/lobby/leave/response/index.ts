/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { LeaveLobbyResponse } from '../../../../packet/lobby/leave/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'

/**
 * The answer to a lobby leave
 * @class
 */
export class LeaveLobbyResponseFormat implements BalancingFormat<LeaveLobbyResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.LEAVE_LOBBY

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<LeaveLobbyResponse> = LeaveLobbyResponse

  /**
   * Reads the return code and message
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): LeaveLobbyResponse {
    return LeaveLobbyResponse.failure(reader.returnCode, reader.debugMessage)
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
