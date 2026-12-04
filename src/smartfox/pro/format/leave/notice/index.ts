import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { RoomLeft } from '../../../packet/leave/notice/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The leaveRoom message from the server
 * @class
 */
export class RoomLeftFormat implements SystemFormat<RoomLeft> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'leaveRoom'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<RoomLeft> = RoomLeft

  /**
   * Reads which room was left
   * @param body the message body
   */
  public read(body: XmlReader): RoomLeft {
    return RoomLeft.of(body.child('rm').integer('id', -1))
  }

  /**
   * Writes the rm element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: RoomLeft, body: XmlWriter): void {
    body
      .attribute('r', packet.room)
      .open('rm')
      .attribute('id', packet.room)
      .close()
  }
}
