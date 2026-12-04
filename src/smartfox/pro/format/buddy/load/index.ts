import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { LoadBuddiesRequest } from '../../../packet/buddy/load/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The loadB message
 * @class
 */
export class LoadBuddiesRequestFormat implements SystemFormat<LoadBuddiesRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'loadB'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<LoadBuddiesRequest> = LoadBuddiesRequest

  /**
   * Nothing to read past the room
   * @param body the message body
   */
  public read(body: XmlReader): LoadBuddiesRequest {
    return LoadBuddiesRequest.of(body.integer('r', -1))
  }

  /**
   * Writes an empty body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: LoadBuddiesRequest, body: XmlWriter): void {
    body.attribute('r', packet.room)
  }
}
