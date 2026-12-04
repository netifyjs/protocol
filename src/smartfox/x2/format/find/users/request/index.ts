import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { SfsArray } from '../../../../data/array/index.ts'
import { MatchExpression } from '../../../../entity/match/index.ts'
import { FindUsersRequest } from '../../../../packet/find/users/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A user search from a client
 * @class
 */
export class FindUsersRequestFormat implements X2Format<FindUsersRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 28

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<FindUsersRequest> = FindUsersRequest

  /**
   * Reads the expression, where to look and the limit
   * @param params the message's parameters
   */
  public read(params: SfsObject): FindUsersRequest {
    return FindUsersRequest.of(
      MatchExpression.fromArray(params.getSfsArray('e') ?? SfsArray.of()),
      params.getNumber('r'),
      params.getUtfString('g'),
      params.getNumber('l') ?? 0,
    )
  }

  /**
   * Writes the expression, then a room or a group, then the limit
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: FindUsersRequest, params: SfsObject): void {
    params.putSfsArray('e', packet.expression.toArray())

    if (packet.room !== null) params.putInt('r', packet.room)
    else if (packet.groupId !== null) params.putUtfString('g', packet.groupId)

    if (packet.limit > 0) params.putShort('l', packet.limit)
  }
}
