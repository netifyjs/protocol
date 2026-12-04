import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { ServerSettingsRequest } from '../../../packet/settings/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * A settings change from a client
 * @class
 */
export class ServerSettingsRequestFormat implements BalancingFormat<ServerSettingsRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.SERVER_SETTINGS

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ServerSettingsRequest> =
    ServerSettingsRequest

  /**
   * Reads the lobby statistics switch
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): ServerSettingsRequest {
    return ServerSettingsRequest.of(
      reader.flag(ParameterCode.SERVER_SETTINGS_LOBBY_STATS),
    )
  }

  /**
   * Writes the lobby statistics switch
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: ServerSettingsRequest, writer: ParameterWriter): void {
    writer.flag(ParameterCode.SERVER_SETTINGS_LOBBY_STATS, packet.lobbyStats)
  }
}
