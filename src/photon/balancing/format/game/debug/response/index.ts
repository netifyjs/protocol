import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { DebugGameResponse } from '../../../../packet/game/debug/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * The answer to a room lookup
 * @class
 */
export class DebugGameResponseFormat implements BalancingFormat<DebugGameResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.DEBUG_GAME

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<DebugGameResponse> = DebugGameResponse

  /**
   * Reads the address and the details, or the error
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): DebugGameResponse {
    if (reader.failed) {
      return DebugGameResponse.failure(reader.returnCode, reader.debugMessage)
    }

    return DebugGameResponse.success(
      reader.text(ParameterCode.ADDRESS),
      reader.byte(ParameterCode.NODE_ID),
      reader.text(ParameterCode.INFO),
    )
  }

  /**
   * Writes the address and the details
   * @param packet what to send
   * @param writer the response's parameters
   */
  public write(packet: DebugGameResponse, writer: ParameterWriter): void {
    writer
      .text(ParameterCode.ADDRESS, packet.address)
      .byte(ParameterCode.NODE_ID, packet.nodeId)
      .text(ParameterCode.INFO, packet.info)
  }
}
