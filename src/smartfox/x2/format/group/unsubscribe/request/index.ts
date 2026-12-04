import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { UnsubscribeRoomGroupRequest } from '../../../../packet/group/unsubscribe/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A group unsubscription from a client
 * @class
 */
export class UnsubscribeRoomGroupRequestFormat implements X2Format<UnsubscribeRoomGroupRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 16

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<UnsubscribeRoomGroupRequest> =
    UnsubscribeRoomGroupRequest

  /**
   * Reads the group
   * @param params the message's parameters
   */
  public read(params: SfsObject): UnsubscribeRoomGroupRequest {
    return UnsubscribeRoomGroupRequest.of(params.getUtfString('g') ?? '')
  }

  /**
   * Writes the group
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: UnsubscribeRoomGroupRequest, params: SfsObject): void {
    params.putUtfString('g', packet.groupId)
  }
}
