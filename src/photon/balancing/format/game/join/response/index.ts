import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { ServerRole, type ServerRoleId } from '../../../../role/index.ts'
import { JoinGameResponse } from '../../../../packet/game/join/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import { RoomEntryFormat } from '../../../shared/entry/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * Where a room lives, the room itself, or why the join failed
 * @class
 */
export class JoinGameResponseFormat implements BalancingFormat<JoinGameResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.JOIN_GAME

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<JoinGameResponse> = JoinGameResponse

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
  public read(reader: ParameterReader): JoinGameResponse {
    if (reader.failed) {
      return JoinGameResponse.failure(reader.returnCode, reader.debugMessage)
    }

    if (this.role === ServerRole.GAME) {
      const entry = this.entry.read(reader.require(ParameterCode.ACTOR_NUMBER))
      if (entry !== null) return JoinGameResponse.game(entry)
    }

    return JoinGameResponse.master(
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
  public write(packet: JoinGameResponse, writer: ParameterWriter): void {
    writer
      .text(ParameterCode.ADDRESS, packet.address)
      .text(ParameterCode.ROOM_NAME, packet.roomName)
      .value(ParameterCode.TOKEN, packet.token)
      .byte(ParameterCode.NODE_ID, packet.nodeId)
    this.entry.write(packet.entry, writer)
  }
}
