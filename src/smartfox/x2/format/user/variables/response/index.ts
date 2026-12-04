import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { UserVariable } from '../../../../entity/variable/user/index.ts'
import { SetUserVariablesResponse } from '../../../../packet/user/variables/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * User variables that changed
 * @class
 */
export class SetUserVariablesResponseFormat implements X2Format<SetUserVariablesResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 12

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SetUserVariablesResponse> =
    SetUserVariablesResponse

  /**
   * Reads the user id and the changed variables
   * @param params the message's parameters
   */
  public read(params: SfsObject): SetUserVariablesResponse {
    return SetUserVariablesResponse.of(
      params.getNumber('u') ?? -1,
      UserVariable.fromList(params.getSfsArray('vl')),
    )
  }

  /**
   * Writes the user id and the changed variables
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: SetUserVariablesResponse, params: SfsObject): void {
    params
      .putInt('u', packet.user)
      .putSfsArray('vl', UserVariable.toList(packet.variables))
  }
}
