import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { GoOnlineRequest } from '../../../../packet/buddy/online/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * An online state change from a client
 * @class
 */
export class GoOnlineRequestFormat implements X2Format<GoOnlineRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 205

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GoOnlineRequest> = GoOnlineRequest

  /**
   * Reads the flag
   * @param params the message's parameters
   */
  public read(params: SfsObject): GoOnlineRequest {
    return GoOnlineRequest.of(params.getBool('o') ?? false)
  }

  /**
   * Writes the flag
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: GoOnlineRequest, params: SfsObject): void {
    params.putBool('o', packet.online)
  }
}
