import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { ModeratorMessageRequest } from '../../../../packet/chat/moderator/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The modMsg message from a client
 * @class
 */
export class ModeratorMessageRequestFormat implements SystemFormat<ModeratorMessageRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'modMsg'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<ModeratorMessageRequest> =
    ModeratorMessageRequest

  /**
   * Reads the message and who it reaches
   * @param body the message body
   */
  public read(body: XmlReader): ModeratorMessageRequest {
    const txt = body.child('txt')
    const code = txt.attribute('t')

    return ModeratorMessageRequest.of(
      body.integer('r', -1),
      code === 'u' ? 'user' : code === 'r' ? 'room' : 'zone',
      txt.integer('id', -1),
      txt.decoded(),
    )
  }

  /**
   * Writes the txt element with its scope
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: ModeratorMessageRequest, body: XmlWriter): void {
    body
      .attribute('r', packet.room)
      .open('txt')
      .attribute('t', packet.scope.charAt(0))
      .attribute('id', packet.target)
      .encoded(packet.text)
      .close()
  }
}
