import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { BuddyPermissionRequest } from '../../../../packet/buddy/permission/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The bPrm message from a client
 * @class
 */
export class BuddyPermissionRequestFormat implements SystemFormat<BuddyPermissionRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'bPrm'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BuddyPermissionRequest> =
    BuddyPermissionRequest

  /**
   * Reads who asked and the answer
   * @param body the message body
   */
  public read(body: XmlReader): BuddyPermissionRequest {
    const node = body.child('n')

    return BuddyPermissionRequest.of(
      node.decoded(),
      node.attribute('res') === 'g',
    )
  }

  /**
   * Writes the n element with the answer
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: BuddyPermissionRequest, body: XmlWriter): void {
    body
      .attribute('r', -1)
      .open('n')
      .attribute('res', packet.granted ? 'g' : 'r')
      .text(packet.name)
      .close()
  }
}
