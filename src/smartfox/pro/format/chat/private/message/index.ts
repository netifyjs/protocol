import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { PrivateMessage } from '../../../../packet/chat/private/message/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The prvMsg message from the server
 * @class
 */
export class PrivateMessageFormat implements SystemFormat<PrivateMessage> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'prvMsg'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<PrivateMessage> = PrivateMessage

  /**
   * Reads who whispered and what they said
   * @param body the message body
   */
  public read(body: XmlReader): PrivateMessage {
    return PrivateMessage.of(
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
  public write(packet: PrivateMessage, body: XmlWriter): void {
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
