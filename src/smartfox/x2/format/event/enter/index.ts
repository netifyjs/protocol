import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { SfsArray } from '../../../data/array/index.ts'
import type { SfsObject } from '../../../data/object/index.ts'
import { User } from '../../../entity/user/index.ts'
import { UserEnterRoomEvent } from '../../../packet/event/enter/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * Someone walked into a room the client is in
 * @class
 */
export class UserEnterRoomEventFormat implements X2Format<UserEnterRoomEvent> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Id both clients have hard-coded
   */
  public readonly action: number = 1000

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<UserEnterRoomEvent> = UserEnterRoomEvent

  /**
   * Reads the room and the newcomer with their seat
   * @param params the message's parameters
   */
  public read(params: SfsObject): UserEnterRoomEvent {
    const user = User.fromArray(params.getSfsArray('u') ?? SfsArray.of())

    return UserEnterRoomEvent.of(
      params.getNumber('r') ?? -1,
      user,
      user.playerId,
    )
  }

  /**
   * Writes the room and the newcomer with their seat
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: UserEnterRoomEvent, params: SfsObject): void {
    params.putInt('r', packet.room)
    if (packet.user === null) return

    params.putSfsArray('u', packet.user.toArray(packet.playerId))
  }
}
