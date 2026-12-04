import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { PhotonHashtable } from '../../../../../binary/hashtable/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { SetPropertiesRequest } from '../../../../packet/properties/set/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * A property change from a client
 * @class
 */
export class SetPropertiesRequestFormat implements BalancingFormat<SetPropertiesRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.SET_PROPERTIES

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SetPropertiesRequest> = SetPropertiesRequest

  /**
   * Reads the change and whose properties it is for
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): SetPropertiesRequest {
    return SetPropertiesRequest.of(
      reader
        .require(ParameterCode.PROPERTIES)
        .table(ParameterCode.PROPERTIES) ?? PhotonHashtable.of(),
      reader.int(ParameterCode.ACTOR_NUMBER) ?? 0,
      reader.flag(ParameterCode.BROADCAST) ?? false,
      reader.table(ParameterCode.EXPECTED_VALUES),
      reader.convertible(ParameterCode.EVENT_FORWARD),
    )
  }

  /**
   * Writes the change and whose properties it is for
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: SetPropertiesRequest, writer: ParameterWriter): void {
    writer
      .table(ParameterCode.PROPERTIES, packet.properties)
      .int(
        ParameterCode.ACTOR_NUMBER,
        packet.actorNumber > 0 ? packet.actorNumber : null,
      )
      .flag(ParameterCode.BROADCAST, packet.broadcast ? true : null)
      .table(ParameterCode.EXPECTED_VALUES, packet.expectedValues)
      .byte(ParameterCode.EVENT_FORWARD, packet.webFlags)
  }
}
