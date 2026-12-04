import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { CreateGameResponse } from '../../../../packet/game/create/response/index.ts'
import { ServerRole, type ServerRoleId } from '../../../../role/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import { RoomEntryFormat } from '../../../shared/entry/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * Where a new room lives, the room itself, or why it could not be made
 * @class
 */
export class CreateGameResponseFormat implements BalancingFormat<CreateGameResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.CREATE_GAME

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<CreateGameResponse> = CreateGameResponse

  /**
   * Which kind of server the response comes from
   */
  private readonly role: ServerRoleId

  /**
   * Handles the room state a Game Server sends
   */
  private readonly entry: RoomEntryFormat = new RoomEntryFormat()

  /**
   * @param role which kind of server the response comes from
   */
  public constructor(role: ServerRoleId) {
    this.role = role
  }

  /**
   * Reads the address, the room state, or the error
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): CreateGameResponse {
    if (reader.failed) {
      return CreateGameResponse.failure(reader.returnCode, reader.debugMessage)
    }

    if (this.role === ServerRole.GAME) {
      const entry = this.entry.read(reader.require(ParameterCode.ACTOR_NUMBER))
      if (entry !== null) return CreateGameResponse.game(entry)
    }

    return CreateGameResponse.master(
      reader.require(ParameterCode.ADDRESS).text(ParameterCode.ADDRESS) ?? '',
      reader.text(ParameterCode.ROOM_NAME),
      reader.value(ParameterCode.TOKEN),
      reader.byte(ParameterCode.NODE_ID),
    )
  }

  /**
   * Writes whichever answer the response holds
   * @param packet what to send
   * @param writer the response's parameters
   */
  public write(packet: CreateGameResponse, writer: ParameterWriter): void {
    writer
      .text(ParameterCode.ADDRESS, packet.address)
      .text(ParameterCode.ROOM_NAME, packet.roomName)
      .value(ParameterCode.TOKEN, packet.token)
      .byte(ParameterCode.NODE_ID, packet.nodeId)
    this.entry.write(packet.entry, writer)
  }
}
