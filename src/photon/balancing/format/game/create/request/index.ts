import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { CreateGameRequest } from '../../../../packet/game/create/request/index.ts'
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
 * A room creation from a client
 * @class
 */
export class CreateGameRequestFormat implements BalancingFormat<CreateGameRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.CREATE_GAME

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<CreateGameRequest> = CreateGameRequest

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
  public read(reader: ParameterReader): CreateGameRequest {
    return CreateGameRequest.of(
      reader.text(ParameterCode.ROOM_NAME),
      this.lobby.read(reader),
      reader.texts(ParameterCode.ADD),
      reader.value(ParameterCode.TICKET),
      reader.table(ParameterCode.PLAYER_PROPERTIES),
      reader.flag(ParameterCode.BROADCAST) ?? false,
      this.options.read(reader),
      reader.convertible(ParameterCode.EVENT_FORWARD),
    )
  }

  /**
   * Writes whatever the request holds
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: CreateGameRequest, writer: ParameterWriter): void {
    writer.text(ParameterCode.ROOM_NAME, packet.roomName)
    this.lobby.write(packet.lobby, writer)

    writer
      .texts(ParameterCode.ADD, packet.expectedUsers)
      .value(ParameterCode.TICKET, packet.ticket)
      .table(ParameterCode.PLAYER_PROPERTIES, packet.playerProperties)
      .flag(ParameterCode.BROADCAST, packet.broadcast ? true : null)
      .byte(ParameterCode.EVENT_FORWARD, packet.webFlags)
    this.options.write(packet.options, writer)
  }
}
