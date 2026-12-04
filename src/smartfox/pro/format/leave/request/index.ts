import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { LeaveRoomRequest } from '../../../packet/leave/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The leaveRoom message from a client
 * @class
 */
export class LeaveRoomRequestFormat implements SystemFormat<LeaveRoomRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'leaveRoom'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<LeaveRoomRequest> = LeaveRoomRequest

  /**
   * Reads which room to leave
   * @param body the message body
   */
  public read(body: XmlReader): LeaveRoomRequest {
    return LeaveRoomRequest.of(body.child('rm').integer('id', -1))
  }

  /**
   * Writes the rm element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: LeaveRoomRequest, body: XmlWriter): void {
    body
      .attribute('r', packet.room)
      .open('rm')
      .attribute('id', packet.room)
      .close()
  }
}
