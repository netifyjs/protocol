import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { PublicMessage } from '../../../../packet/chat/public/message/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The pubMsg message from the server
 * @class
 */
export class PublicMessageFormat implements SystemFormat<PublicMessage> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'pubMsg'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<PublicMessage> = PublicMessage

  /**
   * Reads who spoke and what they said
   * @param body the message body
   */
  public read(body: XmlReader): PublicMessage {
    return PublicMessage.of(
      body.integer('r', -1),
      body.child('user').integer('id', -1),
      body.child('txt').decoded(),
    )
  }

  /**
   * Writes the sender and the txt element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: PublicMessage, body: XmlWriter): void {
    body
      .attribute('r', packet.room)
      .open('user')
      .attribute('id', packet.user)
      .close()
      .open('txt')
      .encoded(packet.text)
      .close()
  }
}
