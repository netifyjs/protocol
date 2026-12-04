import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { PrivateMessageRequest } from '../../../../packet/chat/private/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The prvMsg message from a client
 * @class
 */
export class PrivateMessageRequestFormat implements SystemFormat<PrivateMessageRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'prvMsg'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<PrivateMessageRequest> =
    PrivateMessageRequest

  /**
   * Reads the whisper and who it is for
   * @param body the message body
   */
  public read(body: XmlReader): PrivateMessageRequest {
    const txt = body.child('txt')

    return PrivateMessageRequest.of(
      body.integer('r', -1),
      txt.integer('rcp', -1),
      txt.decoded(),
    )
  }

  /**
   * Writes the txt element with its recipient
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: PrivateMessageRequest, body: XmlWriter): void {
    body
      .attribute('r', packet.room)
      .open('txt')
      .attribute('rcp', packet.recipient)
      .encoded(packet.text)
      .close()
  }
}
