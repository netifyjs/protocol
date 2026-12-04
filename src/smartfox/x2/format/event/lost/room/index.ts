import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { RoomLostEvent } from '../../../../packet/event/lost/room/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A room was removed
 * @class
 */
export class RoomLostEventFormat implements X2Format<RoomLostEvent> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Id both clients have hard-coded
   */
  public readonly action: number = 1003

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<RoomLostEvent> = RoomLostEvent

  /**
   * Reads the room id
   * @param params the message's parameters
   */
  public read(params: SfsObject): RoomLostEvent {
    return RoomLostEvent.of(params.getNumber('r') ?? -1)
  }

  /**
   * Writes the room id
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: RoomLostEvent, params: SfsObject): void {
    params.putInt('r', packet.room)
  }
}
