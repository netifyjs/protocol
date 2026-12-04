import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { SfsArray } from '../../../../data/array/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { Buddy } from '../../../../entity/buddy/index.ts'
import { BuddyVariable } from '../../../../entity/variable/buddy/index.ts'
import { InitBuddyListResponse } from '../../../../packet/buddy/init/response/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A user's buddy list, or why it could not be loaded
 * @class
 */
export class InitBuddyListResponseFormat implements X2Format<InitBuddyListResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 200

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<InitBuddyListResponse> =
    InitBuddyListResponse

  /**
   * Reads the buddies, own variables and states, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): InitBuddyListResponse {
    const error = SfsError.read(params)
    if (error !== null) return InitBuddyListResponse.failure(error)

    return InitBuddyListResponse.success(
      this.buddies(params.getSfsArray('bl')),
      BuddyVariable.fromList(params.getSfsArray('mv')),
      params.getUtfStringArray('bs') ?? [],
    )
  }

  /**
   * Writes the buddies, own variables and states, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: InitBuddyListResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params
      .putSfsArray('bl', this.list(packet.buddies))
      .putSfsArray('mv', BuddyVariable.toList(packet.variables))
      .putUtfStringArray('bs', packet.states)
  }

  /**
   * Buddies out of a list as it travelled
   * @param list one array each, or null
   */
  private buddies(list: SfsArray | null): Buddy[] {
    const buddies: Buddy[] = []
    if (list === null) return buddies

    for (const entry of list.entries()) {
      if (entry.value instanceof SfsArray) {
        buddies.push(Buddy.fromArray(entry.value))
      }
    }

    return buddies
  }

  /**
   * Buddies as a list for the wire
   * @param buddies who to list
   */
  private list(buddies: readonly Buddy[]): SfsArray {
    const list = SfsArray.of()
    for (const buddy of buddies) {
      list.addSfsArray(buddy.toArray())
    }

    return list
  }
}
