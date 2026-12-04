import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { UnsubscribeRoomGroupResponse } from '../../../../packet/group/unsubscribe/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * Confirms a group was dropped, or says why not
 * @class
 */
export class UnsubscribeRoomGroupResponseFormat implements X2Format<UnsubscribeRoomGroupResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 16

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<UnsubscribeRoomGroupResponse> =
    UnsubscribeRoomGroupResponse

  /**
   * Reads the group, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): UnsubscribeRoomGroupResponse {
    const error = SfsError.read(params)
    if (error !== null) return UnsubscribeRoomGroupResponse.failure(error)

    return UnsubscribeRoomGroupResponse.success(params.getUtfString('g') ?? '')
  }

  /**
   * Writes the group, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: UnsubscribeRoomGroupResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params.putUtfString('g', packet.group)
  }
}
