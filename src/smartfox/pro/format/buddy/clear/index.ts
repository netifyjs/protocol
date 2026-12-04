import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { ClearBuddiesRequest } from '../../../packet/buddy/clear/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The clearB message
 * @class
 */
export class ClearBuddiesRequestFormat implements SystemFormat<ClearBuddiesRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'clearB'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<ClearBuddiesRequest> = ClearBuddiesRequest

  /**
   * Nothing to read past the room
   * @param body the message body
   */
  public read(body: XmlReader): ClearBuddiesRequest {
    return ClearBuddiesRequest.of(body.integer('r', -1))
  }

  /**
   * Writes an empty body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: ClearBuddiesRequest, body: XmlWriter): void {
    body.attribute('r', packet.room)
  }
}
