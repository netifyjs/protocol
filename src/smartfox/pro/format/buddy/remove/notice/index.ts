import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { BuddyRemoved } from '../../../../packet/buddy/remove/notice/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The remB message
 * @class
 */
export class BuddyRemovedFormat implements SystemFormat<BuddyRemoved> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'remB'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BuddyRemoved> = BuddyRemoved

  /**
   * Reads who was removed
   * @param body the message body
   */
  public read(body: XmlReader): BuddyRemoved {
    return BuddyRemoved.of(body.child('n').decoded())
  }

  /**
   * Writes the n element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: BuddyRemoved, body: XmlWriter): void {
    body.attribute('r', -1).open('n').text(packet.name).close()
  }
}
