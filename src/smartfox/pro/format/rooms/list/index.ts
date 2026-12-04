import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { RoomList } from '../../../packet/rooms/list/index.ts'
import type { Room } from '../../../room/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import { RoomEntry } from '../../entry/room/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The rmList message
 * @class
 */
export class RoomListFormat implements SystemFormat<RoomList> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'rmList'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<RoomList> = RoomList

  /**
   * Reads and writes each room
   */
  private readonly entry: RoomEntry = new RoomEntry()

  /**
   * Reads every rm element
   * @param body the message body
   */
  public read(body: XmlReader): RoomList {
    const rooms: Room[] = []
    for (const node of body.child('rmList').children('rm')) {
      rooms.push(this.entry.read(node))
    }

    return RoomList.of(rooms)
  }

  /**
   * Writes one rm element per room
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: RoomList, body: XmlWriter): void {
    body.attribute('r', 0).open('rmList')
    for (const room of packet.rooms) {
      this.entry.write(room, body)
    }

    body.end()
  }
}
