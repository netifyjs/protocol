import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { SfsArray } from '../../../../data/array/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { Room } from '../../../../entity/room/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { SubscribeRoomGroupResponse } from '../../../../packet/group/subscribe/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A group's rooms for a new subscriber, or why they were refused
 * @class
 */
export class SubscribeRoomGroupResponseFormat implements X2Format<SubscribeRoomGroupResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 15

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SubscribeRoomGroupResponse> =
    SubscribeRoomGroupResponse

  /**
   * Reads the group and its rooms, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): SubscribeRoomGroupResponse {
    const error = SfsError.read(params)
    if (error !== null) return SubscribeRoomGroupResponse.failure(error)

    return SubscribeRoomGroupResponse.success(
      params.getUtfString('g') ?? '',
      this.rooms(params.getSfsArray('rl')),
    )
  }

  /**
   * Writes the group and its rooms, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: SubscribeRoomGroupResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params
      .putUtfString('g', packet.group)
      .putSfsArray('rl', this.list(packet.rooms))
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
