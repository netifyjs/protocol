import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { ChangeRoomNameResponse } from '../../../../packet/room/rename/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A room's new name, or why it kept the old one
 * @class
 */
export class ChangeRoomNameResponseFormat implements X2Format<ChangeRoomNameResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 8

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ChangeRoomNameResponse> =
    ChangeRoomNameResponse

  /**
   * Reads the room id and its new name, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): ChangeRoomNameResponse {
    const error = SfsError.read(params)
    if (error !== null) return ChangeRoomNameResponse.failure(error)

    return ChangeRoomNameResponse.success(
      params.getNumber('r') ?? -1,
      params.getUtfString('n') ?? '',
    )
  }

  /**
   * Writes the room id and its new name, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: ChangeRoomNameResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params.putInt('r', packet.room).putUtfString('n', packet.name)
  }
}
