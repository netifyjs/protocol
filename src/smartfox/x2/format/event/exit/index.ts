import type { PacketType } from '../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../data/object/index.ts'
import { UserExitRoomEvent } from '../../../packet/event/exit/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * Someone left a room
 * @class
 */
export class UserExitRoomEventFormat implements X2Format<UserExitRoomEvent> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Id both clients have hard-coded
   */
  public readonly action: number = 1004

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<UserExitRoomEvent> = UserExitRoomEvent

  /**
   * Reads the room and user ids
   * @param params the message's parameters
   */
  public read(params: SfsObject): UserExitRoomEvent {
    return UserExitRoomEvent.of(
      params.getNumber('r') ?? -1,
      params.getNumber('u') ?? -1,
    )
  }

  /**
   * Writes the room and user ids
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: UserExitRoomEvent, params: SfsObject): void {
    params.putInt('r', packet.room).putInt('u', packet.user)
  }
}
