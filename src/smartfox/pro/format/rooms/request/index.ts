import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { RoomListRequest } from '../../../packet/rooms/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The getRmList message
 * @class
 */
export class RoomListRequestFormat implements SystemFormat<RoomListRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'getRmList'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<RoomListRequest> = RoomListRequest

  /**
   * Nothing to read past the room
   * @param body the message body
   */
  public read(body: XmlReader): RoomListRequest {
    return RoomListRequest.of(body.integer('r', -1))
  }

  /**
   * Writes an empty body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: RoomListRequest, body: XmlWriter): void {
    body.attribute('r', packet.room)
  }
}
