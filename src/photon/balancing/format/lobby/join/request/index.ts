import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { LobbyFormat } from '../../../shared/lobby/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { JoinLobbyRequest } from '../../../../packet/lobby/join/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * A lobby join from a client
 * @class
 */
export class JoinLobbyRequestFormat implements BalancingFormat<JoinLobbyRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.JOIN_LOBBY

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<JoinLobbyRequest> = JoinLobbyRequest

  /**
   * Handles the two lobby parameters
   */
  private readonly lobby: LobbyFormat = new LobbyFormat()

  /**
   * Reads the lobby and the list limits
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): JoinLobbyRequest {
    return JoinLobbyRequest.of(
      this.lobby.read(reader),
      reader.int(ParameterCode.GAME_LIST_COUNT),
      reader.table(ParameterCode.GAME_PROPERTIES),
    )
  }

  /**
   * Writes the lobby and the list limits
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: JoinLobbyRequest, writer: ParameterWriter): void {
    this.lobby.write(packet.lobby, writer)

    writer
      .int(ParameterCode.GAME_LIST_COUNT, packet.gameListCount)
      .table(ParameterCode.GAME_PROPERTIES, packet.gameProperties)
  }
}
