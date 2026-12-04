import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { LeaveRoomRequest } from '../../../../packet/room/leave/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A room leave from a client
 * @class
 */
export class LeaveRoomRequestFormat implements X2Format<LeaveRoomRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 14

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<LeaveRoomRequest> = LeaveRoomRequest

  /**
   * Reads the room if one was named
   * @param params the message's parameters
   */
  public read(params: SfsObject): LeaveRoomRequest {
    return LeaveRoomRequest.of(params.getNumber('r'))
  }

  /**
   * Writes the room if one was named
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: LeaveRoomRequest, params: SfsObject): void {
    if (packet.room !== null) params.putInt('r', packet.room)
  }
}
