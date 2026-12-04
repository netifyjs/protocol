/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { JoinLobbyResponse } from '../../../../packet/lobby/join/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'

/**
 * The answer to a lobby join
 * @class
 */
export class JoinLobbyResponseFormat implements BalancingFormat<JoinLobbyResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.JOIN_LOBBY

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<JoinLobbyResponse> = JoinLobbyResponse

  /**
   * Reads the return code and message
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): JoinLobbyResponse {
    return JoinLobbyResponse.failure(reader.returnCode, reader.debugMessage)
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
