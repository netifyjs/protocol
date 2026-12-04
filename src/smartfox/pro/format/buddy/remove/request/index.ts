import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { RemoveBuddyRequest } from '../../../../packet/buddy/remove/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The remB message
 * @class
 */
export class RemoveBuddyRequestFormat implements SystemFormat<RemoveBuddyRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'remB'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<RemoveBuddyRequest> = RemoveBuddyRequest

  /**
   * Reads who to remove
   * @param body the message body
   */
  public read(body: XmlReader): RemoveBuddyRequest {
    return RemoveBuddyRequest.of(body.child('n').decoded())
  }

  /**
   * Writes the n element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: RemoveBuddyRequest, body: XmlWriter): void {
    body.attribute('r', -1).open('n').text(packet.name).close()
  }
}
