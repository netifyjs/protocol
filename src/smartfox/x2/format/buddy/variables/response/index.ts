import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { BuddyVariable } from '../../../../entity/variable/buddy/index.ts'
import { SetBuddyVariablesResponse } from '../../../../packet/buddy/variables/response/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * Buddy variables that changed, or why they did not
 * @class
 */
export class SetBuddyVariablesResponseFormat implements X2Format<SetBuddyVariablesResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 204

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SetBuddyVariablesResponse> =
    SetBuddyVariablesResponse

  /**
   * Reads the owner and the changed variables, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): SetBuddyVariablesResponse {
    const error = SfsError.read(params)
    if (error !== null) return SetBuddyVariablesResponse.failure(error)

    return SetBuddyVariablesResponse.success(
      params.getUtfString('bn') ?? '',
      BuddyVariable.fromList(params.getSfsArray('bv')),
    )
  }

  /**
   * Writes the owner and the changed variables, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: SetBuddyVariablesResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params
      .putUtfString('bn', packet.name)
      .putSfsArray('bv', BuddyVariable.toList(packet.variables))
  }
}
