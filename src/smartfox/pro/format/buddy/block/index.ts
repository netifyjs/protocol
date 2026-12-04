import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { BlockBuddyRequest } from '../../../packet/buddy/block/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The setB message
 * @class
 */
export class BlockBuddyRequestFormat implements SystemFormat<BlockBuddyRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'setB'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BlockBuddyRequest> = BlockBuddyRequest

  /**
   * Reads who to block or unblock
   * @param body the message body
   */
  public read(body: XmlReader): BlockBuddyRequest {
    const node = body.child('n')

    return BlockBuddyRequest.of(node.decoded(), node.flag('x'))
  }

  /**
   * Writes the n element with its flag
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: BlockBuddyRequest, body: XmlWriter): void {
    body
      .attribute('r', -1)
      .open('n')
      .attribute('x', packet.blocked)
      .text(packet.name)
      .close()
  }
}
