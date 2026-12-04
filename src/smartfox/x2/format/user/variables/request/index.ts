import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { UserVariable } from '../../../../entity/variable/user/index.ts'
import { SetUserVariablesRequest } from '../../../../packet/user/variables/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A user variable update from a client
 * @class
 */
export class SetUserVariablesRequestFormat implements X2Format<SetUserVariablesRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 12

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SetUserVariablesRequest> =
    SetUserVariablesRequest

  /**
   * Reads the variables
   * @param params the message's parameters
   */
  public read(params: SfsObject): SetUserVariablesRequest {
    return SetUserVariablesRequest.of(
      UserVariable.fromList(params.getSfsArray('vl')),
    )
  }

  /**
   * Writes the variables
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: SetUserVariablesRequest, params: SfsObject): void {
    params.putSfsArray('vl', UserVariable.toList(packet.variables))
  }
}
