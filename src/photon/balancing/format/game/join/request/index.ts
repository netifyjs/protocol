import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { JoinMode } from '../../../../code/join/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { JoinGameRequest } from '../../../../packet/game/join/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import { LobbyFormat } from '../../../shared/lobby/index.ts'
import { RoomOptionsFormat } from '../../../shared/options/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * A join by room name from a client
 * @class
 */
export class JoinGameRequestFormat implements BalancingFormat<JoinGameRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.JOIN_GAME

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<JoinGameRequest> = JoinGameRequest

  /**
   * Handles the two lobby parameters
   */
  private readonly lobby: LobbyFormat = new LobbyFormat()

  /**
   * Handles the room options block
   */
  private readonly options: RoomOptionsFormat = new RoomOptionsFormat()

  /**
   * Reads the short form or the full one
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): JoinGameRequest {
    return JoinGameRequest.of(
      reader.require(ParameterCode.ROOM_NAME).text(ParameterCode.ROOM_NAME) ??
        '',
      reader.convertible(ParameterCode.JOIN_MODE) ?? JoinMode.DEFAULT,
      this.lobby.read(reader),
      reader.texts(ParameterCode.ADD),
      reader.value(ParameterCode.TICKET),
      reader.table(ParameterCode.PLAYER_PROPERTIES),
      reader.flag(ParameterCode.BROADCAST) ?? false,
      this.options.read(reader),
      reader.int(ParameterCode.ACTOR_NUMBER),
      reader.int(ParameterCode.CACHE_SLICE_INDEX),
      reader.flag(ParameterCode.FORCE_REJOIN) ?? false,
      reader.convertible(ParameterCode.EVENT_FORWARD),
    )
  }

  /**
   * Writes whatever the request holds
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: JoinGameRequest, writer: ParameterWriter): void {
    writer
      .text(ParameterCode.ROOM_NAME, packet.roomName)
      .byte(
        ParameterCode.JOIN_MODE,
        packet.joinMode === JoinMode.DEFAULT ? null : packet.joinMode,
      )
    this.lobby.write(packet.lobby, writer)

    writer
      .texts(ParameterCode.ADD, packet.expectedUsers)
      .value(ParameterCode.TICKET, packet.ticket)
      .table(ParameterCode.PLAYER_PROPERTIES, packet.playerProperties)
      .flag(ParameterCode.BROADCAST, packet.broadcast ? true : null)
      .int(ParameterCode.ACTOR_NUMBER, packet.actorNumber)
      .int(ParameterCode.CACHE_SLICE_INDEX, packet.cacheSliceIndex)
      .flag(ParameterCode.FORCE_REJOIN, packet.forceRejoin ? true : null)
      .byte(ParameterCode.EVENT_FORWARD, packet.webFlags)
    this.options.write(packet.options, writer)
  }
}
