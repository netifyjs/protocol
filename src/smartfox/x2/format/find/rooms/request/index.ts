import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { SfsArray } from '../../../../data/array/index.ts'
import { MatchExpression } from '../../../../entity/match/index.ts'
import { FindRoomsRequest } from '../../../../packet/find/rooms/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A room search from a client
 * @class
 */
export class FindRoomsRequestFormat implements X2Format<FindRoomsRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 27

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<FindRoomsRequest> = FindRoomsRequest

  /**
   * Reads the expression, the group and the limit
   * @param params the message's parameters
   */
  public read(params: SfsObject): FindRoomsRequest {
    return FindRoomsRequest.of(
      MatchExpression.fromArray(params.getSfsArray('e') ?? SfsArray.of()),
      params.getUtfString('g'),
      params.getNumber('l') ?? 0,
    )
  }

  /**
   * Writes the expression, then the group and limit if set
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: FindRoomsRequest, params: SfsObject): void {
    params.putSfsArray('e', packet.expression.toArray())

    if (packet.groupId !== null) params.putUtfString('g', packet.groupId)
    if (packet.limit > 0) params.putShort('l', packet.limit)
  }
}
