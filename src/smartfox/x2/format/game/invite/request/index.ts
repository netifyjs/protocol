import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { InviteUsersRequest } from '../../../../packet/game/invite/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * An invitation from a client
 * @class
 */
export class InviteUsersRequestFormat implements X2Format<InviteUsersRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 300

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<InviteUsersRequest> = InviteUsersRequest

  /**
   * Reads who is invited, the time limit and the data
   * @param params the message's parameters
   */
  public read(params: SfsObject): InviteUsersRequest {
    return InviteUsersRequest.of(
      params.getIntArray('iu') ?? [],
      params.getNumber('t') ?? 0,
      params.getSfsObject('p'),
    )
  }

  /**
   * Writes who is invited, the time limit and any data
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: InviteUsersRequest, params: SfsObject): void {
    params
      .putIntArray('iu', packet.invited)
      .putShort('t', packet.secondsForAnswer)

    if (packet.params !== null) params.putSfsObject('p', packet.params)
  }
}
