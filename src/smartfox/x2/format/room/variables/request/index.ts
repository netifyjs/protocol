import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { RoomVariable } from '../../../../entity/variable/room/index.ts'
import { SetRoomVariablesRequest } from '../../../../packet/room/variables/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A room variable update from a client
 * @class
 */
export class SetRoomVariablesRequestFormat implements X2Format<SetRoomVariablesRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 11

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SetRoomVariablesRequest> =
    SetRoomVariablesRequest

  /**
   * Reads the variables and the room
   * @param params the message's parameters
   */
  public read(params: SfsObject): SetRoomVariablesRequest {
    return SetRoomVariablesRequest.of(
      RoomVariable.fromList(params.getSfsArray('vl')),
      params.getNumber('r') ?? -1,
    )
  }

  /**
   * Writes the variables and the room
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: SetRoomVariablesRequest, params: SfsObject): void {
    params
      .putSfsArray('vl', RoomVariable.toList(packet.variables))
      .putInt('r', packet.room)
  }
}
