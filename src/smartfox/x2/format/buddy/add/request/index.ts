import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { AddBuddyRequest } from '../../../../packet/buddy/add/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A buddy added by a client
 * @class
 */
export class AddBuddyRequestFormat implements X2Format<AddBuddyRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 201

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<AddBuddyRequest> = AddBuddyRequest

  /**
   * Reads the name
   * @param params the message's parameters
   */
  public read(params: SfsObject): AddBuddyRequest {
    return AddBuddyRequest.of(params.getUtfString('bn') ?? '')
  }

  /**
   * Writes the name
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: AddBuddyRequest, params: SfsObject): void {
    params.putUtfString('bn', packet.name)
  }
}
