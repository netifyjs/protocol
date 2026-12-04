import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { FindFriendsRequest } from '../../../packet/friends/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * A friend search from a client
 * @class
 */
export class FindFriendsRequestFormat implements BalancingFormat<FindFriendsRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.FIND_FRIENDS

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<FindFriendsRequest> = FindFriendsRequest

  /**
   * Reads the user ids and the options
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): FindFriendsRequest {
    return FindFriendsRequest.of(
      reader
        .require(ParameterCode.FIND_FRIENDS_REQUEST_LIST)
        .texts(ParameterCode.FIND_FRIENDS_REQUEST_LIST) ?? [],
      reader.int(ParameterCode.FIND_FRIENDS_OPTIONS),
    )
  }

  /**
   * Writes the user ids and the options
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: FindFriendsRequest, writer: ParameterWriter): void {
    writer
      .texts(ParameterCode.FIND_FRIENDS_REQUEST_LIST, packet.userIds)
      .int(ParameterCode.FIND_FRIENDS_OPTIONS, packet.options)
  }
}
