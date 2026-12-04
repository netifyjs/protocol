import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { GetRegionsResponse } from '../../../packet/regions/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * The answer to a region list request
 * @class
 */
export class GetRegionsResponseFormat implements BalancingFormat<GetRegionsResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.GET_REGIONS

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GetRegionsResponse> = GetRegionsResponse

  /**
   * Reads the two parallel arrays, or the error
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): GetRegionsResponse {
    if (reader.failed) {
      return GetRegionsResponse.failure(reader.returnCode, reader.debugMessage)
    }

    reader.require(ParameterCode.REGION).require(ParameterCode.ADDRESS)

    return GetRegionsResponse.success(
      reader.texts(ParameterCode.REGION) ?? [],
      reader.texts(ParameterCode.ADDRESS) ?? [],
    )
  }

  /**
   * Writes the two parallel arrays
   * @param packet what to send
   * @param writer the response's parameters
   */
  public write(packet: GetRegionsResponse, writer: ParameterWriter): void {
    if (!packet.succeeded) return

    writer
      .texts(ParameterCode.REGION, packet.regions)
      .texts(ParameterCode.ADDRESS, packet.addresses)
  }
}
