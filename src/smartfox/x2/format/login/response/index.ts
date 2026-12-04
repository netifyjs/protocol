import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { SfsArray } from '../../../data/array/index.ts'
import { SfsObject } from '../../../data/object/index.ts'
import { Privilege } from '../../../entity/privilege/index.ts'
import { Room } from '../../../entity/room/index.ts'
import { SfsError } from '../../../packet/error/index.ts'
import { LoginResponse } from '../../../packet/login/response/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * The server's answer to a login
 * @class
 */
export class LoginResponseFormat implements X2Format<LoginResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 1

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<LoginResponse> = LoginResponse

  /**
   * Reads who the user is and what they can see, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): LoginResponse {
    const error = SfsError.read(params)
    if (error !== null) return LoginResponse.failure(error)

    return LoginResponse.success(
      params.getNumber('id') ?? -1,
      params.getUtfString('un') ?? '',
      params.getNumber('pi') ?? Privilege.GUEST,
      params.getUtfString('zn') ?? '',
      this.rooms(params.getSfsArray('rl')),
      params.getNumber('rs') ?? 0,
      params.getSfsObject('p'),
    )
  }

  /**
   * Writes who the user is and what they can see, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: LoginResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params
      .putSfsArray('rl', this.list(packet.rooms))
      .putInt('id', packet.id)
      .putUtfString('un', packet.name)
      .putShort('pi', packet.privilege)
      .putShort('rs', packet.reconnectionSeconds)
      .putUtfString('zn', packet.zone)
      .putSfsObject('p', packet.params ?? SfsObject.of())
  }

  /**
   * Rooms out of a list as it travelled
   * @param list one array each, or null
   */
  private rooms(list: SfsArray | null): Room[] {
    const rooms: Room[] = []
    if (list === null) return rooms

    for (const entry of list.entries()) {
      if (entry.value instanceof SfsArray) {
        rooms.push(Room.fromArray(entry.value))
      }
    }

    return rooms
  }

  /**
   * Rooms as a list for the wire
   * @param rooms what to list
   */
  private list(rooms: readonly Room[]): SfsArray {
    const list = SfsArray.of()
    for (const room of rooms) {
      list.addSfsArray(room.toArray())
    }

    return list
  }
}
