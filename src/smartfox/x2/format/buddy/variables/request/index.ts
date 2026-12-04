import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { BuddyVariable } from '../../../../entity/variable/buddy/index.ts'
import { SetBuddyVariablesRequest } from '../../../../packet/buddy/variables/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A buddy variable update from a client
 * @class
 */
export class SetBuddyVariablesRequestFormat implements X2Format<SetBuddyVariablesRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 204

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SetBuddyVariablesRequest> =
    SetBuddyVariablesRequest

  /**
   * Reads the variables
   * @param params the message's parameters
   */
  public read(params: SfsObject): SetBuddyVariablesRequest {
    return SetBuddyVariablesRequest.of(
      BuddyVariable.fromList(params.getSfsArray('bv')),
    )
  }

  /**
   * Writes the variables
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: SetBuddyVariablesRequest, params: SfsObject): void {
    params.putSfsArray('bv', BuddyVariable.toList(packet.variables))
  }
}
