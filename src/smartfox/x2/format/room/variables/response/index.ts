import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { RoomVariable } from '../../../../entity/variable/room/index.ts'
import { SetRoomVariablesResponse } from '../../../../packet/room/variables/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * Room variables that changed
 * @class
 */
export class SetRoomVariablesResponseFormat implements X2Format<SetRoomVariablesResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 11

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SetRoomVariablesResponse> =
    SetRoomVariablesResponse

  /**
   * Reads the room id and the changed variables
   * @param params the message's parameters
   */
  public read(params: SfsObject): SetRoomVariablesResponse {
    return SetRoomVariablesResponse.of(
      params.getNumber('r') ?? -1,
      RoomVariable.fromList(params.getSfsArray('vl')),
    )
  }

  /**
   * Writes the room id and the changed variables
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: SetRoomVariablesResponse, params: SfsObject): void {
    params
      .putInt('r', packet.room)
      .putSfsArray('vl', RoomVariable.toList(packet.variables))
  }
}
