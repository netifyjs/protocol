import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { SfsArray } from '../../../../data/array/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { Buddy } from '../../../../entity/buddy/index.ts'
import { AddBuddyResponse } from '../../../../packet/buddy/add/response/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A buddy that joined the list, or why they did not
 * @class
 */
export class AddBuddyResponseFormat implements X2Format<AddBuddyResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 201

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<AddBuddyResponse> = AddBuddyResponse

  /**
   * Reads the added buddy, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): AddBuddyResponse {
    const error = SfsError.read(params)
    if (error !== null) return AddBuddyResponse.failure(error)

    return AddBuddyResponse.success(
      Buddy.fromArray(params.getSfsArray('bn') ?? SfsArray.of()),
    )
  }

  /**
   * Writes the added buddy as a full array, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: AddBuddyResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    if (packet.buddy !== null) params.putSfsArray('bn', packet.buddy.toArray())
  }
}
