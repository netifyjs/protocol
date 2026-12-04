import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { ChangeRoomCapacityRequest } from '../../../../packet/room/capacity/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A room resize from a client
 * @class
 */
export class ChangeRoomCapacityRequestFormat implements X2Format<ChangeRoomCapacityRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 19

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ChangeRoomCapacityRequest> =
    ChangeRoomCapacityRequest

  /**
   * Reads the room and both limits
   * @param params the message's parameters
   */
  public read(params: SfsObject): ChangeRoomCapacityRequest {
    return ChangeRoomCapacityRequest.of(
      params.getNumber('r') ?? -1,
      params.getNumber('u') ?? 0,
      params.getNumber('s') ?? 0,
    )
  }

  /**
   * Writes the room and both limits as ints
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: ChangeRoomCapacityRequest, params: SfsObject): void {
    params
      .putInt('r', packet.room)
      .putInt('u', packet.maxUsers)
      .putInt('s', packet.maxSpectators)
  }
}
