import type { PacketType } from '../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../data/object/index.ts'
import { UserCountChangeEvent } from '../../../packet/event/count/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * New head counts for a room
 * @class
 */
export class UserCountChangeEventFormat implements X2Format<UserCountChangeEvent> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Id both clients have hard-coded
   */
  public readonly action: number = 1001

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<UserCountChangeEvent> = UserCountChangeEvent

  /**
   * Reads the room and both counts
   * @param params the message's parameters
   */
  public read(params: SfsObject): UserCountChangeEvent {
    return UserCountChangeEvent.of(
      params.getNumber('r') ?? -1,
      params.getNumber('uc') ?? 0,
      params.getNumber('sc') ?? 0,
    )
  }

  /**
   * Writes the room and both counts
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: UserCountChangeEvent, params: SfsObject): void {
    params
      .putInt('r', packet.room)
      .putShort('uc', packet.userCount)
      .putShort('sc', packet.spectatorCount)
  }
}
