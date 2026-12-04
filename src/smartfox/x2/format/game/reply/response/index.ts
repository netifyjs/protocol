import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { InvitationReply } from '../../../../entity/invitation/index.ts'
import { User } from '../../../../entity/user/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { InvitationReplyResponse } from '../../../../packet/game/reply/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * An invited user's answer for the inviter, or why a reply was refused
 * @class
 */
export class InvitationReplyResponseFormat implements X2Format<InvitationReplyResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 301

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<InvitationReplyResponse> =
    InvitationReplyResponse

  /**
   * Reads who answered and how, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): InvitationReplyResponse {
    const error = SfsError.read(params)
    if (error !== null) return InvitationReplyResponse.failure(error)

    const reply = params.getUnsignedByte('ri') ?? InvitationReply.REFUSE
    const data = params.getSfsObject('p')

    const invitee = params.getSfsArray('u')
    if (params.has('ui') || invitee === null) {
      return InvitationReplyResponse.known(
        params.getNumber('ui') ?? -1,
        reply,
        data,
      )
    }

    return InvitationReplyResponse.success(User.fromArray(invitee), reply, data)
  }

  /**
   * Writes who answered and how, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: InvitationReplyResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    if (packet.invitee === null) params.putInt('ui', packet.inviteeId)
    else params.putSfsArray('u', packet.invitee.toArray())

    params.putByte('ri', packet.reply)
    if (packet.params !== null) params.putSfsObject('p', packet.params)
  }
}
