import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { SfsArray } from '../../../../data/array/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { User } from '../../../../entity/user/index.ts'
import { FindUsersResponse } from '../../../../packet/find/users/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * Users that matched a search
 * @class
 */
export class FindUsersResponseFormat implements X2Format<FindUsersResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 28

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<FindUsersResponse> = FindUsersResponse

  /**
   * Reads the matching users
   * @param params the message's parameters
   */
  public read(params: SfsObject): FindUsersResponse {
    return FindUsersResponse.of(this.users(params.getSfsArray('fu')))
  }

  /**
   * Writes the matching users
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: FindUsersResponse, params: SfsObject): void {
    params.putSfsArray('fu', this.list(packet.users))
  }

  /**
   * Users out of a list as it travelled
   * @param list one array each, or null
   */
  private users(list: SfsArray | null): User[] {
    const users: User[] = []
    if (list === null) return users

    for (const entry of list.entries()) {
      if (entry.value instanceof SfsArray) {
        users.push(User.fromArray(entry.value))
      }
    }

    return users
  }

  /**
   * Users as a list for the wire
   * @param users who to list
   */
  private list(users: readonly User[]): SfsArray {
    const list = SfsArray.of()
    for (const user of users) {
      list.addSfsArray(user.toArray())
    }

    return list
  }
}
