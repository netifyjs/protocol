import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { User } from '../../../../entity/user/index.ts'
import { InvitationEvent } from '../../../../packet/game/invite/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * An invitation as the invited user gets it
 * @class
 */
export class InvitationEventFormat implements X2Format<InvitationEvent> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 300

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<InvitationEvent> = InvitationEvent

  /**
   * Reads the invitation with its inviter as an id or as full data
   * @param params the message's parameters
   */
  public read(params: SfsObject): InvitationEvent {
    const id = params.getNumber('ii') ?? -1
    const seconds = params.getNumber('t') ?? 0
    const data = params.getSfsObject('p')

    const inviter = params.getSfsArray('u')
    if (params.has('ui') || inviter === null) {
      return InvitationEvent.known(
        id,
        params.getNumber('ui') ?? -1,
        seconds,
        data,
      )
    }

    return InvitationEvent.of(id, User.fromArray(inviter), seconds, data)
  }

  /**
   * Writes the invitation with its inviter as an id or as full data
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: InvitationEvent, params: SfsObject): void {
    if (packet.inviter === null) params.putInt('ui', packet.inviterId)
    else params.putSfsArray('u', packet.inviter.toArray())

    params.putShort('t', packet.secondsForAnswer).putInt('ii', packet.id)
    if (packet.params !== null) params.putSfsObject('p', packet.params)
  }
}
