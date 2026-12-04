/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { PingRequest } from '../../../packet/ping/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'

/**
 * A ping from a client
 * @class
 */
export class PingRequestFormat implements BalancingFormat<PingRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.PING

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<PingRequest> = PingRequest

  /**
   * Carries no parameters
   */
  public read(): PingRequest {
    return PingRequest.of()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
