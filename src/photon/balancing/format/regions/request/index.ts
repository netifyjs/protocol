import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { GetRegionsRequest } from '../../../packet/regions/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * A region list request from a client
 * @class
 */
export class GetRegionsRequestFormat implements BalancingFormat<GetRegionsRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.GET_REGIONS

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GetRegionsRequest> = GetRegionsRequest

  /**
   * Reads the application id
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): GetRegionsRequest {
    return GetRegionsRequest.of(reader.text(ParameterCode.APPLICATION_ID))
  }

  /**
   * Writes the application id
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: GetRegionsRequest, writer: ParameterWriter): void {
    writer.text(ParameterCode.APPLICATION_ID, packet.applicationId)
  }
}
