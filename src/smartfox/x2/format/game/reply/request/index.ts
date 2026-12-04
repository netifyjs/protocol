import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { InvitationReply } from '../../../../entity/invitation/index.ts'
import { InvitationReplyRequest } from '../../../../packet/game/reply/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * An invitation answer from a client
 * @class
 */
export class InvitationReplyRequestFormat implements X2Format<InvitationReplyRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 301

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<InvitationReplyRequest> =
    InvitationReplyRequest

  /**
   * Reads the invitation, the answer and the data
   * @param params the message's parameters
   */
  public read(params: SfsObject): InvitationReplyRequest {
    return InvitationReplyRequest.of(
      params.getNumber('i') ?? -1,
      params.getUnsignedByte('r') ?? InvitationReply.REFUSE,
      params.getSfsObject('p'),
    )
  }

  /**
   * Writes the invitation, the answer and any data
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: InvitationReplyRequest, params: SfsObject): void {
    params.putInt('i', packet.invitation).putByte('r', packet.reply)

    if (packet.params !== null) params.putSfsObject('p', packet.params)
  }
}
