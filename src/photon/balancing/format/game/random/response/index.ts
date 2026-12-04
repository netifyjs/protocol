import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { JoinRandomGameResponse } from '../../../../packet/game/random/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * The answer to a random join
 * @class
 */
export class JoinRandomGameResponseFormat implements BalancingFormat<JoinRandomGameResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.JOIN_RANDOM_GAME

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<JoinRandomGameResponse> =
    JoinRandomGameResponse

  /**
   * Reads the address and room name, or the error
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): JoinRandomGameResponse {
    if (reader.failed) {
      return JoinRandomGameResponse.failure(
        reader.returnCode,
        reader.debugMessage,
      )
    }

    return JoinRandomGameResponse.success(
      reader.require(ParameterCode.ADDRESS).text(ParameterCode.ADDRESS) ?? '',
      reader.text(ParameterCode.ROOM_NAME) ?? '',
      reader.byte(ParameterCode.NODE_ID),
      reader.value(ParameterCode.TOKEN),
    )
  }

  /**
   * Writes the address and room name
   * @param packet what to send
   * @param writer the response's parameters
   */
  public write(packet: JoinRandomGameResponse, writer: ParameterWriter): void {
    writer
      .text(ParameterCode.ADDRESS, packet.address)
      .text(ParameterCode.ROOM_NAME, packet.roomName)
      .byte(ParameterCode.NODE_ID, packet.nodeId)
      .value(ParameterCode.TOKEN, packet.token)
  }
}
