import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { MatchExpression } from '../../../../entity/match/index.ts'
import { QuickJoinGameRequest } from '../../../../packet/game/quick/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A quick game join from a client
 * @class
 */
export class QuickJoinGameRequestFormat implements X2Format<QuickJoinGameRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 303

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<QuickJoinGameRequest> = QuickJoinGameRequest

  /**
   * Reads where to look, the room to leave and the expression
   * @param params the message's parameters
   */
  public read(params: SfsObject): QuickJoinGameRequest {
    const expression = params.getSfsArray('me')

    return QuickJoinGameRequest.of(
      expression === null ? null : MatchExpression.fromArray(expression),
      params.getUtfStringArray('gl'),
      params.getIntArray('rl'),
      params.getNumber('tl'),
    )
  }

  /**
   * Writes groups or else rooms, then the optional keys
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: QuickJoinGameRequest, params: SfsObject): void {
    if (packet.groups !== null) params.putUtfStringArray('gl', packet.groups)
    else if (packet.rooms !== null) params.putIntArray('rl', packet.rooms)

    if (packet.roomToLeave !== null) params.putInt('tl', packet.roomToLeave)
    if (packet.expression !== null) {
      params.putSfsArray('me', packet.expression.toArray())
    }
  }
}
