import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { BuddyRooms } from '../../../../packet/buddy/room/reply/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The roomB message from the server
 * @class
 */
export class BuddyRoomsFormat implements SystemFormat<BuddyRooms> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'roomB'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BuddyRooms> = BuddyRooms

  /**
   * Reads the comma separated room ids
   * @param body the message body
   */
  public read(body: XmlReader): BuddyRooms {
    const list = body.child('br').attribute('r')
    const rooms: number[] = []

    if (list.length > 0) {
      for (const id of list.split(',')) {
        rooms.push(Number(id))
      }
    }

    return BuddyRooms.of(rooms)
  }

  /**
   * Writes the br element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: BuddyRooms, body: XmlWriter): void {
    body
      .attribute('r', -1)
      .open('br')
      .attribute('r', packet.rooms.join(','))
      .close()
  }
}
