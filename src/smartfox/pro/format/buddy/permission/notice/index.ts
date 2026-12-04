import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { BuddyPermission } from '../../../../packet/buddy/permission/notice/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The bPrm message from the server
 * @class
 */
export class BuddyPermissionFormat implements SystemFormat<BuddyPermission> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'bPrm'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BuddyPermission> = BuddyPermission

  /**
   * Reads who is asking and their note
   * @param body the message body
   */
  public read(body: XmlReader): BuddyPermission {
    return BuddyPermission.of(
      body.child('n').decoded(),
      body.child('txt').decoded(),
    )
  }

  /**
   * Writes the n element, and txt for a message
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: BuddyPermission, body: XmlWriter): void {
    body.attribute('r', -1).open('n').text(packet.name).close()

    if (packet.text.length === 0) return
    body.open('txt').encoded(packet.text).close()
  }
}
