/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { LeaveLobbyRequest } from '../../../../packet/lobby/leave/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'

/**
 * A lobby leave from a client
 * @class
 */
export class LeaveLobbyRequestFormat implements BalancingFormat<LeaveLobbyRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.LEAVE_LOBBY

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<LeaveLobbyRequest> = LeaveLobbyRequest

  /**
   * Carries no parameters
   */
  public read(): LeaveLobbyRequest {
    return LeaveLobbyRequest.of()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
