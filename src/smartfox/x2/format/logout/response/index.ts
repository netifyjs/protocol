import type { PacketType } from '../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../data/object/index.ts'
import { LogoutResponse } from '../../../packet/logout/response/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * Tells a client it left its zone
 * @class
 */
export class LogoutResponseFormat implements X2Format<LogoutResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 2

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<LogoutResponse> = LogoutResponse

  /**
   * Reads the zone that was left
   * @param params the message's parameters
   */
  public read(params: SfsObject): LogoutResponse {
    return LogoutResponse.of(params.getUtfString('zn') ?? '')
  }

  /**
   * Writes the zone that was left
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: LogoutResponse, params: SfsObject): void {
    params.putUtfString('zn', packet.zone)
  }
}
