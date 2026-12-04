import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { GetPropertiesResponse } from '../../../../packet/properties/get/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * The answer to a property query
 * @class
 */
export class GetPropertiesResponseFormat implements BalancingFormat<GetPropertiesResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.GET_PROPERTIES

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GetPropertiesResponse> =
    GetPropertiesResponse

  /**
   * Reads both property tables, or the error
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): GetPropertiesResponse {
    if (reader.failed) {
      return GetPropertiesResponse.failure(
        reader.returnCode,
        reader.debugMessage,
      )
    }

    return GetPropertiesResponse.success(
      reader.table(ParameterCode.PLAYER_PROPERTIES),
      reader.table(ParameterCode.GAME_PROPERTIES),
    )
  }

  /**
   * Writes both property tables
   * @param packet what to send
   * @param writer the response's parameters
   */
  public write(packet: GetPropertiesResponse, writer: ParameterWriter): void {
    writer
      .table(ParameterCode.PLAYER_PROPERTIES, packet.actorProperties)
      .table(ParameterCode.GAME_PROPERTIES, packet.gameProperties)
  }
}
