import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { RoomDeleted } from '../../../packet/create/deleted/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The roomDel message
 * @class
 */
export class RoomDeletedFormat implements SystemFormat<RoomDeleted> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'roomDel'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<RoomDeleted> = RoomDeleted

  /**
   * Reads which room went
   * @param body the message body
   */
  public read(body: XmlReader): RoomDeleted {
    return RoomDeleted.of(body.child('rm').integer('id', -1))
  }

  /**
   * Writes the rm element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: RoomDeleted, body: XmlWriter): void {
    body.attribute('r', 0).open('rm').attribute('id', packet.room).close()
  }
}
