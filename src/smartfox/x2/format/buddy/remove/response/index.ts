import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { RemoveBuddyResponse } from '../../../../packet/buddy/remove/response/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A buddy that left the list, or why they stayed
 * @class
 */
export class RemoveBuddyResponseFormat implements X2Format<RemoveBuddyResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 203

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<RemoveBuddyResponse> = RemoveBuddyResponse

  /**
   * Reads the removed name, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): RemoveBuddyResponse {
    const error = SfsError.read(params)
    if (error !== null) return RemoveBuddyResponse.failure(error)

    return RemoveBuddyResponse.success(params.getUtfString('bn') ?? '')
  }

  /**
   * Writes the removed name, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: RemoveBuddyResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params.putUtfString('bn', packet.name)
  }
}
