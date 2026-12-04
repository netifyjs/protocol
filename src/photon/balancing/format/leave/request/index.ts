import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { LeaveRequest } from '../../../packet/leave/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * A leave from a client
 * @class
 */
export class LeaveRequestFormat implements BalancingFormat<LeaveRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.LEAVE

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<LeaveRequest> = LeaveRequest

  /**
   * Reads how the actor leaves
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): LeaveRequest {
    return LeaveRequest.of(
      reader.flag(ParameterCode.IS_INACTIVE) ?? false,
      reader.convertible(ParameterCode.EVENT_FORWARD),
    )
  }

  /**
   * Writes how the actor leaves
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: LeaveRequest, writer: ParameterWriter): void {
    writer
      .flag(ParameterCode.IS_INACTIVE, packet.isInactive ? true : null)
      .byte(ParameterCode.EVENT_FORWARD, packet.webFlags)
  }
}
