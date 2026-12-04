import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { ChangeRoomPasswordRequest } from '../../../../packet/room/password/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A room password change from a client
 * @class
 */
export class ChangeRoomPasswordRequestFormat implements X2Format<ChangeRoomPasswordRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 9

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ChangeRoomPasswordRequest> =
    ChangeRoomPasswordRequest

  /**
   * Reads the room and its new password
   * @param params the message's parameters
   */
  public read(params: SfsObject): ChangeRoomPasswordRequest {
    return ChangeRoomPasswordRequest.of(
      params.getNumber('r') ?? -1,
      params.getUtfString('p') ?? '',
    )
  }

  /**
   * Writes the room and its new password
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: ChangeRoomPasswordRequest, params: SfsObject): void {
    params.putInt('r', packet.room).putUtfString('p', packet.password)
  }
}
