import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { RemoveBuddyRequest } from '../../../../packet/buddy/remove/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A buddy removed by a client
 * @class
 */
export class RemoveBuddyRequestFormat implements X2Format<RemoveBuddyRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 203

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<RemoveBuddyRequest> = RemoveBuddyRequest

  /**
   * Reads the name
   * @param params the message's parameters
   */
  public read(params: SfsObject): RemoveBuddyRequest {
    return RemoveBuddyRequest.of(params.getUtfString('bn') ?? '')
  }

  /**
   * Writes the name
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: RemoveBuddyRequest, params: SfsObject): void {
    params.putUtfString('bn', packet.name)
  }
}
