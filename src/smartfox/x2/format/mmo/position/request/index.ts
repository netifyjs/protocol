import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { Vec3D } from '../../../../entity/vector/index.ts'
import { SetUserPositionRequest } from '../../../../packet/mmo/position/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A position update from a client
 * @class
 */
export class SetUserPositionRequestFormat implements X2Format<SetUserPositionRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 30

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SetUserPositionRequest> =
    SetUserPositionRequest

  /**
   * Reads the room and the position in either number kind
   * @param params the message's parameters
   */
  public read(params: SfsObject): SetUserPositionRequest {
    return SetUserPositionRequest.of(
      Vec3D.fromEntry(params.entry('v')),
      params.getNumber('r') ?? -1,
    )
  }

  /**
   * Writes the room, then the position as ints or floats
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: SetUserPositionRequest, params: SfsObject): void {
    params.putInt('r', packet.room)

    if (packet.position !== null) packet.position.put(params, 'v')
  }
}
