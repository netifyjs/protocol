import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { ChangeRoomPasswordResponse } from '../../../../packet/room/password/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * Whether a room now needs a password, or why that did not change
 * @class
 */
export class ChangeRoomPasswordResponseFormat implements X2Format<ChangeRoomPasswordResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 9

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ChangeRoomPasswordResponse> =
    ChangeRoomPasswordResponse

  /**
   * Reads the room id and its password flag, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): ChangeRoomPasswordResponse {
    const error = SfsError.read(params)
    if (error !== null) return ChangeRoomPasswordResponse.failure(error)

    return ChangeRoomPasswordResponse.success(
      params.getNumber('r') ?? -1,
      params.getBool('p') ?? false,
    )
  }

  /**
   * Writes the room id and its password flag, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: ChangeRoomPasswordResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params.putInt('r', packet.room).putBool('p', packet.passwordProtected)
  }
}
