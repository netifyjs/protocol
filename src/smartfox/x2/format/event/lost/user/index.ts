import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { UserLostEvent } from '../../../../packet/event/lost/user/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * Someone dropped off the server
 * @class
 */
export class UserLostEventFormat implements X2Format<UserLostEvent> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Id both clients have hard-coded
   */
  public readonly action: number = 1002

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<UserLostEvent> = UserLostEvent

  /**
   * Reads the user id
   * @param params the message's parameters
   */
  public read(params: SfsObject): UserLostEvent {
    return UserLostEvent.of(params.getNumber('u') ?? -1)
  }

  /**
   * Writes the user id
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: UserLostEvent, params: SfsObject): void {
    params.putInt('u', packet.user)
  }
}
