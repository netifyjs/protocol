import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { DebugGameRequest } from '../../../../packet/game/debug/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * A room lookup from an operator
 * @class
 */
export class DebugGameRequestFormat implements BalancingFormat<DebugGameRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.DEBUG_GAME

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<DebugGameRequest> = DebugGameRequest

  /**
   * Reads the room name and the note
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): DebugGameRequest {
    return DebugGameRequest.of(
      reader.require(ParameterCode.ROOM_NAME).text(ParameterCode.ROOM_NAME) ??
        '',
      reader.text(ParameterCode.INFO),
    )
  }

  /**
   * Writes the room name and the note
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: DebugGameRequest, writer: ParameterWriter): void {
    writer
      .text(ParameterCode.ROOM_NAME, packet.roomName)
      .text(ParameterCode.INFO, packet.info)
  }
}
