import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { PublicMessageRequest } from '../../../../packet/chat/public/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The pubMsg message from a client
 * @class
 */
export class PublicMessageRequestFormat implements SystemFormat<PublicMessageRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'pubMsg'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<PublicMessageRequest> = PublicMessageRequest

  /**
   * Reads the chat line
   * @param body the message body
   */
  public read(body: XmlReader): PublicMessageRequest {
    return PublicMessageRequest.of(
      body.integer('r', -1),
      body.child('txt').decoded(),
    )
  }

  /**
   * Writes the txt element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: PublicMessageRequest, body: XmlWriter): void {
    body.attribute('r', packet.room).open('txt').encoded(packet.text).close()
  }
}
