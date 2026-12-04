import type { PacketType } from '../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../data/object/index.ts'
import { LoginRequest } from '../../../packet/login/request/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * A login from a client
 * @class
 */
export class LoginRequestFormat implements X2Format<LoginRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 1

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<LoginRequest> = LoginRequest

  /**
   * Reads zone, name, password and extra data
   * @param params the message's parameters
   */
  public read(params: SfsObject): LoginRequest {
    return LoginRequest.of(
      params.getUtfString('zn') ?? '',
      params.getUtfString('un') ?? '',
      params.getUtfString('pw') ?? '',
      params.getSfsObject('p'),
    )
  }

  /**
   * Writes zone, name, password and extra data
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: LoginRequest, params: SfsObject): void {
    params
      .putUtfString('zn', packet.zone)
      .putUtfString('un', packet.name)
      .putUtfString('pw', packet.password)

    if (packet.params !== null) params.putSfsObject('p', packet.params)
  }
}
