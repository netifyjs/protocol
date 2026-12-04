import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { SfsArray } from '../../../../data/array/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { MMOItem } from '../../../../entity/item/index.ts'
import { User } from '../../../../entity/user/index.ts'
import {
  SetUserPositionResponse,
  type ProximityItem,
  type ProximityUser,
} from '../../../../packet/mmo/position/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * Who and what entered or left a user's area of interest
 * @class
 */
export class SetUserPositionResponseFormat implements X2Format<SetUserPositionResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 30

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SetUserPositionResponse> =
    SetUserPositionResponse

  /**
   * Reads the room and the four lists, missing ones as empty
   * @param params the message's parameters
   */
  public read(params: SfsObject): SetUserPositionResponse {
    return SetUserPositionResponse.of(
      params.getNumber('r') ?? -1,
      this.users(params.getSfsArray('p')),
      params.getIntArray('m') ?? [],
      this.items(params.getSfsArray('q')),
      params.getIntArray('n') ?? [],
    )
  }

  /**
   * Writes the room and all four lists
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: SetUserPositionResponse, params: SfsObject): void {
    const users = SfsArray.of()
    for (const added of packet.addedUsers) {
      users.addSfsArray(added.user.toArray(added.playerId, added.entry))
    }

    const items = SfsArray.of()
    for (const added of packet.addedItems) {
      items.addSfsArray(added.item.toArray(added.entry))
    }

    params
      .putInt('r', packet.room)
      .putIntArray('m', packet.removedUsers)
      .putSfsArray('p', users)
      .putIntArray('n', packet.removedItems)
      .putSfsArray('q', items)
  }

  /**
   * Users who came into view, out of a list as it travelled
   * @param list one array each, or null
   */
  private users(list: SfsArray | null): ProximityUser[] {
    const users: ProximityUser[] = []
    if (list === null) return users

    for (const entry of list.entries()) {
      if (!(entry.value instanceof SfsArray)) continue

      const user = User.fromArray(entry.value)
      users.push({ user, playerId: user.playerId, entry: user.entry })
    }

    return users
  }

  /**
   * Items that came into view, out of a list as it travelled
   * @param list one array each, or null
   */
  private items(list: SfsArray | null): ProximityItem[] {
    const items: ProximityItem[] = []
    if (list === null) return items

    for (const entry of list.entries()) {
      if (!(entry.value instanceof SfsArray)) continue

      const item = MMOItem.fromArray(entry.value)
      items.push({ item, entry: item.entry })
    }

    return items
  }
}
