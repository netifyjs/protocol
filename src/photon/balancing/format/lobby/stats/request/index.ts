import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { GetLobbyStatsRequest } from '../../../../packet/lobby/stats/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * A lobby statistics request from a client
 * @class
 */
export class GetLobbyStatsRequestFormat implements BalancingFormat<GetLobbyStatsRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.GET_LOBBY_STATS

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GetLobbyStatsRequest> = GetLobbyStatsRequest

  /**
   * Reads the two parallel arrays
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): GetLobbyStatsRequest {
    return GetLobbyStatsRequest.of(
      reader.texts(ParameterCode.LOBBY_NAME),
      reader.bytes(ParameterCode.LOBBY_TYPE),
    )
  }

  /**
   * Writes the two parallel arrays
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: GetLobbyStatsRequest, writer: ParameterWriter): void {
    writer
      .texts(ParameterCode.LOBBY_NAME, packet.names)
      .bytes(ParameterCode.LOBBY_TYPE, packet.types)
  }
}
