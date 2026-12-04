import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { ChangeGroupsRequest } from '../../../packet/groups/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * An interest group change from a client
 * @class
 */
export class ChangeGroupsRequestFormat implements BalancingFormat<ChangeGroupsRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.CHANGE_GROUPS

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ChangeGroupsRequest> = ChangeGroupsRequest

  /**
   * Reads the groups to leave and to join
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): ChangeGroupsRequest {
    return ChangeGroupsRequest.of(
      reader.bytes(ParameterCode.REMOVE),
      reader.bytes(ParameterCode.ADD),
    )
  }

  /**
   * Writes the groups to leave and to join
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: ChangeGroupsRequest, writer: ParameterWriter): void {
    writer
      .bytes(ParameterCode.REMOVE, packet.remove)
      .bytes(ParameterCode.ADD, packet.add)
  }
}
