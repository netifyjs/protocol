import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { BecomePlayerRequest } from '../../../../packet/seat/player/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The swSpec message
 * @class
 */
export class BecomePlayerRequestFormat implements SystemFormat<BecomePlayerRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'swSpec'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BecomePlayerRequest> = BecomePlayerRequest

  /**
   * Nothing to read past the room
   * @param body the message body
   */
  public read(body: XmlReader): BecomePlayerRequest {
    return BecomePlayerRequest.of(body.integer('r', -1))
  }

  /**
   * Writes an empty body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: BecomePlayerRequest, body: XmlWriter): void {
    body.attribute('r', packet.room)
  }
}
