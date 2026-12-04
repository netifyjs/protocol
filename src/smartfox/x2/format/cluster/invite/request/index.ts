import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { ClusterInviteUsersRequest } from '../../../../packet/cluster/invite/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A cluster invitation from a client
 * @class
 */
export class ClusterInviteUsersRequestFormat implements X2Format<ClusterInviteUsersRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 502

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ClusterInviteUsersRequest> =
    ClusterInviteUsersRequest

  /**
   * Reads the target, who is invited, the time limit and the data
   * @param params the message's parameters
   */
  public read(params: SfsObject): ClusterInviteUsersRequest {
    return ClusterInviteUsersRequest.of(
      params.getUtfString('ss') ?? '',
      params.getNumber('rr') ?? -1,
      params.getIntArray('iu') ?? [],
      params.getNumber('t') ?? 0,
      params.getSfsObject('p'),
    )
  }

  /**
   * Writes the target, who is invited, the time limit and any data
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: ClusterInviteUsersRequest, params: SfsObject): void {
    params
      .putUtfString('ss', packet.nodeId)
      .putInt('rr', packet.room)
      .putIntArray('iu', packet.invited)
      .putShort('t', packet.secondsForAnswer)

    if (packet.params !== null) params.putSfsObject('p', packet.params)
  }
}
