import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { KickUserRequest } from '../../../../packet/moderation/kick/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A kick from a client
 * @class
 */
export class KickUserRequestFormat implements X2Format<KickUserRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 24

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<KickUserRequest> = KickUserRequest

  /**
   * Reads the user, the delay and the message
   * @param params the message's parameters
   */
  public read(params: SfsObject): KickUserRequest {
    return KickUserRequest.of(
      params.getNumber('u') ?? -1,
      params.getUtfString('m') ?? '',
      params.getNumber('d') ?? 5,
    )
  }

  /**
   * Writes the user, the delay and any message
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: KickUserRequest, params: SfsObject): void {
    params.putInt('u', packet.user).putInt('d', packet.delaySeconds)

    if (packet.message !== '') params.putUtfString('m', packet.message)
  }
}
