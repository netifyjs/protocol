import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import {
  BanMode,
  BanUserRequest,
} from '../../../../packet/moderation/ban/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A ban from a client
 * @class
 */
export class BanUserRequestFormat implements X2Format<BanUserRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 25

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<BanUserRequest> = BanUserRequest

  /**
   * Reads the user, the timings, the mode and the message
   * @param params the message's parameters
   */
  public read(params: SfsObject): BanUserRequest {
    return BanUserRequest.of(
      params.getNumber('u') ?? -1,
      params.getUtfString('m') ?? '',
      params.getNumber('b') ?? BanMode.BY_NAME,
      params.getNumber('d') ?? 5,
      params.getNumber('dh') ?? 24,
    )
  }

  /**
   * Writes the user, the timings, the mode and any message
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: BanUserRequest, params: SfsObject): void {
    params
      .putInt('u', packet.user)
      .putInt('d', packet.delaySeconds)
      .putInt('b', packet.mode)
      .putInt('dh', packet.durationHours)

    if (packet.message !== '') params.putUtfString('m', packet.message)
  }
}
