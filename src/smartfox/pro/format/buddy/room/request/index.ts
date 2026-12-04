import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { BuddyRoomRequest } from '../../../../packet/buddy/room/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The roomB message from a client
 * @class
 */
export class BuddyRoomRequestFormat implements SystemFormat<BuddyRoomRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'roomB'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BuddyRoomRequest> = BuddyRoomRequest

  /**
   * Reads which buddy to find
   * @param body the message body
   */
  public read(body: XmlReader): BuddyRoomRequest {
    return BuddyRoomRequest.of(body.child('b').integer('id', -1))
  }

  /**
   * Writes the b element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: BuddyRoomRequest, body: XmlWriter): void {
    body.attribute('r', -1).open('b').attribute('id', packet.buddy).close()
  }
}
