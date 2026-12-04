import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { ChangeRoomCapacityResponse } from '../../../../packet/room/capacity/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A room's new size, or why it stayed as it was
 * @class
 */
export class ChangeRoomCapacityResponseFormat implements X2Format<ChangeRoomCapacityResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 19

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ChangeRoomCapacityResponse> =
    ChangeRoomCapacityResponse

  /**
   * Reads the room id and both limits, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): ChangeRoomCapacityResponse {
    const error = SfsError.read(params)
    if (error !== null) return ChangeRoomCapacityResponse.failure(error)

    return ChangeRoomCapacityResponse.success(
      params.getNumber('r') ?? -1,
      params.getNumber('u') ?? 0,
      params.getNumber('s') ?? 0,
    )
  }

  /**
   * Writes the room id and both limits as ints, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: ChangeRoomCapacityResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params
      .putInt('r', packet.room)
      .putInt('u', packet.maxUsers)
      .putInt('s', packet.maxSpectators)
  }
}
