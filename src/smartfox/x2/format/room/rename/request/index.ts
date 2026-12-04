import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { ChangeRoomNameRequest } from '../../../../packet/room/rename/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A room rename from a client
 * @class
 */
export class ChangeRoomNameRequestFormat implements X2Format<ChangeRoomNameRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 8

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ChangeRoomNameRequest> =
    ChangeRoomNameRequest

  /**
   * Reads the room and its new name
   * @param params the message's parameters
   */
  public read(params: SfsObject): ChangeRoomNameRequest {
    return ChangeRoomNameRequest.of(
      params.getNumber('r') ?? -1,
      params.getUtfString('n') ?? '',
    )
  }

  /**
   * Writes the room and its new name
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: ChangeRoomNameRequest, params: SfsObject): void {
    params.putInt('r', packet.room).putUtfString('n', packet.name)
  }
}
