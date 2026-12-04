import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { LobbyFormat } from '../../../shared/lobby/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { GetGameListRequest } from '../../../../packet/game/list/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * A room list request from a client
 * @class
 */
export class GetGameListRequestFormat implements BalancingFormat<GetGameListRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.GET_GAME_LIST

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GetGameListRequest> = GetGameListRequest

  /**
   * Handles the two lobby parameters
   */
  private readonly lobby: LobbyFormat = new LobbyFormat()

  /**
   * Reads the lobby and the filter
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): GetGameListRequest {
    return GetGameListRequest.of(
      this.lobby.read(reader),
      reader.text(ParameterCode.DATA),
    )
  }

  /**
   * Writes the lobby and the filter
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: GetGameListRequest, writer: ParameterWriter): void {
    this.lobby.write(packet.lobby, writer)
    writer.text(ParameterCode.DATA, packet.sqlFilter)
  }
}
