import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { AddBuddyRequest } from '../../../../packet/buddy/add/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The addB message
 * @class
 */
export class AddBuddyRequestFormat implements SystemFormat<AddBuddyRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'addB'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<AddBuddyRequest> = AddBuddyRequest

  /**
   * Reads who to add
   * @param body the message body
   */
  public read(body: XmlReader): AddBuddyRequest {
    return AddBuddyRequest.of(body.child('n').decoded())
  }

  /**
   * Writes the n element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: AddBuddyRequest, body: XmlWriter): void {
    body.attribute('r', -1).open('n').text(packet.name).close()
  }
}
