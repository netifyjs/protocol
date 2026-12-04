import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { LobbyStatsFormat } from '../../../shared/stats/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { GetLobbyStatsResponse } from '../../../../packet/lobby/stats/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * The answer to a lobby statistics request
 * @class
 */
export class GetLobbyStatsResponseFormat implements BalancingFormat<GetLobbyStatsResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.GET_LOBBY_STATS

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GetLobbyStatsResponse> =
    GetLobbyStatsResponse

  /**
   * Handles the four parallel arrays
   */
  private readonly stats: LobbyStatsFormat = new LobbyStatsFormat()

  /**
   * Reads the counts, or the error
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): GetLobbyStatsResponse {
    if (reader.failed) {
      return GetLobbyStatsResponse.failure(
        reader.returnCode,
        reader.debugMessage,
      )
    }

    return GetLobbyStatsResponse.success(this.stats.read(reader))
  }

  /**
   * Writes the counts as parallel arrays
   * @param packet what to send
   * @param writer the response's parameters
   */
  public write(packet: GetLobbyStatsResponse, writer: ParameterWriter): void {
    if (packet.succeeded) this.stats.write(packet.stats, writer)
  }
}
