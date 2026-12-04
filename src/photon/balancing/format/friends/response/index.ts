import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { FindFriendsResponse } from '../../../packet/friends/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * The answer to a friend search
 * @class
 */
export class FindFriendsResponseFormat implements BalancingFormat<FindFriendsResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.FIND_FRIENDS

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<FindFriendsResponse> = FindFriendsResponse

  /**
   * Reads the two parallel arrays, or the error
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): FindFriendsResponse {
    if (reader.failed) {
      return FindFriendsResponse.failure(reader.returnCode, reader.debugMessage)
    }

    reader
      .require(ParameterCode.FIND_FRIENDS_RESPONSE_ONLINE_LIST)
      .require(ParameterCode.FIND_FRIENDS_RESPONSE_ROOM_ID_LIST)

    return FindFriendsResponse.success(
      reader.flags(ParameterCode.FIND_FRIENDS_RESPONSE_ONLINE_LIST) ?? [],
      reader.texts(ParameterCode.FIND_FRIENDS_RESPONSE_ROOM_ID_LIST) ?? [],
    )
  }

  /**
   * Writes the two parallel arrays
   * @param packet what to send
   * @param writer the response's parameters
   */
  public write(packet: FindFriendsResponse, writer: ParameterWriter): void {
    if (!packet.succeeded) return

    writer
      .flags(ParameterCode.FIND_FRIENDS_RESPONSE_ONLINE_LIST, packet.online)
      .texts(ParameterCode.FIND_FRIENDS_RESPONSE_ROOM_ID_LIST, packet.rooms)
  }
}
