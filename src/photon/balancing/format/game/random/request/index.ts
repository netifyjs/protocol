import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { JoinMode } from '../../../../code/join/index.ts'
import { MatchmakingMode } from '../../../../code/matchmaking/index.ts'
import { LobbyFormat } from '../../../shared/lobby/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { JoinRandomGameRequest } from '../../../../packet/game/random/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * A random join from a client
 * @class
 */
export class JoinRandomGameRequestFormat implements BalancingFormat<JoinRandomGameRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.JOIN_RANDOM_GAME

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<JoinRandomGameRequest> =
    JoinRandomGameRequest

  /**
   * Handles the two lobby parameters
   */
  private readonly lobby: LobbyFormat = new LobbyFormat()

  /**
   * Reads the filters and the create fallback
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): JoinRandomGameRequest {
    return JoinRandomGameRequest.of(
      reader.table(ParameterCode.GAME_PROPERTIES),
      reader.byte(ParameterCode.MATCHMAKING_TYPE) ?? MatchmakingMode.FILL_ROOM,
      this.lobby.read(reader),
      reader.text(ParameterCode.DATA),
      reader.texts(ParameterCode.ADD),
      reader.value(ParameterCode.TICKET),
      reader.flag(ParameterCode.ALLOW_REPEATS),
      reader.convertible(ParameterCode.JOIN_MODE) ?? JoinMode.DEFAULT,
      reader.text(ParameterCode.ROOM_NAME),
      reader.table(ParameterCode.PROPERTIES),
    )
  }

  /**
   * Writes the filters and the create fallback
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: JoinRandomGameRequest, writer: ParameterWriter): void {
    const mode = packet.matchmakingMode
    const join = packet.joinMode

    writer
      .table(ParameterCode.GAME_PROPERTIES, packet.gameProperties)
      .byte(
        ParameterCode.MATCHMAKING_TYPE,
        mode === MatchmakingMode.FILL_ROOM ? null : mode,
      )
    this.lobby.write(packet.lobby, writer)

    writer
      .text(ParameterCode.DATA, packet.sqlFilter)
      .texts(ParameterCode.ADD, packet.expectedUsers)
      .value(ParameterCode.TICKET, packet.ticket)
      .flag(ParameterCode.ALLOW_REPEATS, packet.allowRepeats)
      .byte(ParameterCode.JOIN_MODE, join === JoinMode.DEFAULT ? null : join)
      .text(ParameterCode.ROOM_NAME, packet.roomName)
      .table(ParameterCode.PROPERTIES, packet.properties)
  }
}
