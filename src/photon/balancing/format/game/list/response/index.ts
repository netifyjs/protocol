import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { PhotonHashtable } from '../../../../../binary/hashtable/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { GetGameListResponse } from '../../../../packet/game/list/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * The answer to a room list request
 * @class
 */
export class GetGameListResponseFormat implements BalancingFormat<GetGameListResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.GET_GAME_LIST

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GetGameListResponse> = GetGameListResponse

  /**
   * Reads the rooms, or the error
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): GetGameListResponse {
    if (reader.failed) {
      return GetGameListResponse.failure(reader.returnCode, reader.debugMessage)
    }

    return GetGameListResponse.success(
      reader.require(ParameterCode.GAME_LIST).table(ParameterCode.GAME_LIST) ??
        PhotonHashtable.of(),
    )
  }

  /**
   * Writes the rooms
   * @param packet what to send
   * @param writer the response's parameters
   */
  public write(packet: GetGameListResponse, writer: ParameterWriter): void {
    writer.table(ParameterCode.GAME_LIST, packet.games)
  }
}
