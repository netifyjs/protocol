import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { AdminMessage } from '../../../packet/chat/admin/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The dmnMsg message
 * @class
 */
export class AdminMessageFormat implements SystemFormat<AdminMessage> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'dmnMsg'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<AdminMessage> = AdminMessage

  /**
   * Reads what the administrator said
   * @param body the message body
   */
  public read(body: XmlReader): AdminMessage {
    return AdminMessage.of(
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
  public write(packet: AdminMessage, body: XmlWriter): void {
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
