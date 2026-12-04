import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { SfsObject } from '../../../../data/object/index.ts'
import { SfsArray } from '../../../../data/array/index.ts'
import { MatchExpression } from '../../../../entity/match/index.ts'
import { CreateRoomRequest } from '../../../../packet/room/create/request/index.ts'
import { CreateRoomRequestFormat } from '../../../../format/room/create/request/index.ts'
import { QuickJoinOrCreateRoomRequest } from '../../../../packet/room/quick/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A quick join or create from a client
 * @class
 */
export class QuickJoinOrCreateRoomRequestFormat implements X2Format<QuickJoinOrCreateRoomRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 31

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<QuickJoinOrCreateRoomRequest> =
    QuickJoinOrCreateRoomRequest

  /**
   * Handles the nested room to create
   */
  private readonly create: CreateRoomRequestFormat =
    new CreateRoomRequestFormat()

  /**
   * Reads the search and the fallback room
   * @param params the message's parameters
   */
  public read(params: SfsObject): QuickJoinOrCreateRoomRequest {
    const settings = params.getSfsObject('rs') ?? SfsObject.of()

    return QuickJoinOrCreateRoomRequest.of(
      MatchExpression.fromArray(params.getSfsArray('me') ?? SfsArray.of()),
      params.getUtfStringArray('gl') ?? [],
      this.create.read(settings).settings,
      params.getNumber('tl'),
    )
  }

  /**
   * Writes the search, then the fallback room as a nested create
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: QuickJoinOrCreateRoomRequest, params: SfsObject): void {
    const settings = SfsObject.of()
    this.create.write(CreateRoomRequest.of(packet.settings), settings)

    params
      .putSfsArray('me', packet.expression.toArray())
      .putUtfStringArray('gl', packet.groups)
      .putSfsObject('rs', settings)

    if (packet.roomToLeave !== null) params.putInt('tl', packet.roomToLeave)
  }
}
