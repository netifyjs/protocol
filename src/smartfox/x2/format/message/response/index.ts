import type { PacketType } from '../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../data/object/index.ts'
import { User } from '../../../entity/user/index.ts'
import { GenericMessageResponse } from '../../../packet/message/response/index.ts'
import { GenericMessageType } from '../../../packet/message/type/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * A chat, moderation, object or buddy message as clients receive it
 * @class
 */
export class GenericMessageResponseFormat implements X2Format<GenericMessageResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 7

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GenericMessageResponse> =
    GenericMessageResponse

  /**
   * Reads whichever keys the sub-type carries
   * @param params the message's parameters
   */
  public read(params: SfsObject): GenericMessageResponse {
    const data = params.getSfsArray('sd')
    const sender = data === null ? null : User.fromArray(data)

    return GenericMessageResponse.of(
      params.getNumber('t') ?? GenericMessageType.PUBLIC,
      params.has('r') ? params.getNumber('r') : null,
      params.getNumber('u') ?? sender?.id ?? -1,
      sender,
      params.getUtfString('m') ?? '',
      params.getSfsObject('p'),
    )
  }

  /**
   * Writes the keys clients read for the sub-type
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: GenericMessageResponse, params: SfsObject): void {
    const type = packet.type
    const moderation =
      type === GenericMessageType.MODERATOR || type === GenericMessageType.ADMIN

    params.putByte('t', type)
    if (packet.room !== null) params.putInt('r', packet.room)
    if (!moderation) params.putInt('u', packet.senderId)
    if (packet.sender !== null)
      params.putSfsArray('sd', packet.sender.toArray())
    if (type !== GenericMessageType.OBJECT) {
      params.putUtfString('m', packet.message)
    }

    if (packet.params !== null) params.putSfsObject('p', packet.params)
  }
}
