import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { SubscribeRoomGroupRequest } from '../../../../packet/group/subscribe/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A group subscription from a client
 * @class
 */
export class SubscribeRoomGroupRequestFormat implements X2Format<SubscribeRoomGroupRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 15

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SubscribeRoomGroupRequest> =
    SubscribeRoomGroupRequest

  /**
   * Reads the group
   * @param params the message's parameters
   */
  public read(params: SfsObject): SubscribeRoomGroupRequest {
    return SubscribeRoomGroupRequest.of(params.getUtfString('g') ?? '')
  }

  /**
   * Writes the group
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: SubscribeRoomGroupRequest, params: SfsObject): void {
    params.putUtfString('g', packet.groupId)
  }
}
