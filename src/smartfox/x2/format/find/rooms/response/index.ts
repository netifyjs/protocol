import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { SfsArray } from '../../../../data/array/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { Room } from '../../../../entity/room/index.ts'
import { FindRoomsResponse } from '../../../../packet/find/rooms/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * Rooms that matched a search
 * @class
 */
export class FindRoomsResponseFormat implements X2Format<FindRoomsResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 27

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<FindRoomsResponse> = FindRoomsResponse

  /**
   * Reads the matching rooms
   * @param params the message's parameters
   */
  public read(params: SfsObject): FindRoomsResponse {
    return FindRoomsResponse.of(this.rooms(params.getSfsArray('fr')))
  }

  /**
   * Writes the matching rooms
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: FindRoomsResponse, params: SfsObject): void {
    params.putSfsArray('fr', this.list(packet.rooms))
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
