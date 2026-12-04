import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { SfsArray } from '../../../../data/array/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { Room } from '../../../../entity/room/index.ts'
import { User } from '../../../../entity/user/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import {
  JoinRoomResponse,
  type Occupant,
} from '../../../../packet/room/join/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * The server's answer to joining a room
 * @class
 */
export class JoinRoomResponseFormat implements X2Format<JoinRoomResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 4

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<JoinRoomResponse> = JoinRoomResponse

  /**
   * Reads the room and everyone in it, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): JoinRoomResponse {
    const error = SfsError.read(params)
    if (error !== null) return JoinRoomResponse.failure(error)

    return JoinRoomResponse.success(
      Room.fromArray(params.getSfsArray('r') ?? SfsArray.of()),
      this.occupants(params.getSfsArray('ul')),
    )
  }

  /**
   * Writes the room and everyone in it, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: JoinRoomResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    const list = SfsArray.of()
    for (const occupant of packet.occupants) {
      list.addSfsArray(occupant.user.toArray(occupant.playerId))
    }

    if (packet.room !== null) params.putSfsArray('r', packet.room.toArray())
    params.putSfsArray('ul', list)
  }

  /**
   * Users and their seats out of a list as it travelled
   * @param list one array each, or null
   */
  private occupants(list: SfsArray | null): Occupant[] {
    const occupants: Occupant[] = []
    if (list === null) return occupants

    for (const entry of list.entries()) {
      if (!(entry.value instanceof SfsArray)) continue

      const user = User.fromArray(entry.value)
      occupants.push({ user, playerId: user.playerId })
    }

    return occupants
  }
}
