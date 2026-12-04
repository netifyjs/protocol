import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import {
  GoOnlineResponse,
  BuddyOnlineState,
} from '../../../../packet/buddy/online/response/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A change in whether someone shows as online to their buddies
 * @class
 */
export class GoOnlineResponseFormat implements X2Format<GoOnlineResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 205

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GoOnlineResponse> = GoOnlineResponse

  /**
   * Reads the name, the state and the user id, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): GoOnlineResponse {
    const error = SfsError.read(params)
    if (error !== null) return GoOnlineResponse.failure(error)

    return GoOnlineResponse.success(
      params.getUtfString('bn') ?? '',
      params.getNumber('o') ?? BuddyOnlineState.OFFLINE,
      params.getNumber('bi') ?? -1,
    )
  }

  /**
   * Writes the name, the state and the user id, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: GoOnlineResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params
      .putUtfString('bn', packet.name)
      .putByte('o', packet.state)
      .putInt('bi', packet.id)
  }
}
