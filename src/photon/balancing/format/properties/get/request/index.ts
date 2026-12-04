import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { GetPropertiesRequest } from '../../../../packet/properties/get/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * A property query from a client
 * @class
 */
export class GetPropertiesRequestFormat implements BalancingFormat<GetPropertiesRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.GET_PROPERTIES

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GetPropertiesRequest> = GetPropertiesRequest

  /**
   * Reads which properties are wanted
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): GetPropertiesRequest {
    return GetPropertiesRequest.of(
      reader.byte(ParameterCode.PROPERTIES),
      reader.ints(ParameterCode.ACTOR_LIST),
      reader.values(ParameterCode.PLAYER_PROPERTIES),
      reader.values(ParameterCode.GAME_PROPERTIES),
    )
  }

  /**
   * Writes which properties are wanted
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: GetPropertiesRequest, writer: ParameterWriter): void {
    writer
      .ints(ParameterCode.ACTOR_LIST, packet.actors)
      .values(ParameterCode.PLAYER_PROPERTIES, packet.actorProperties)
      .values(ParameterCode.GAME_PROPERTIES, packet.gameProperties)
      .byte(ParameterCode.PROPERTIES, packet.kinds)
  }
}
