import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { BuddyAdded } from '../../../../packet/buddy/add/notice/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'
import { BuddyEntry } from '../../../entry/buddy/index.ts'

/**
 * The bAdd message
 * @class
 */
export class BuddyAddedFormat implements SystemFormat<BuddyAdded> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'bAdd'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BuddyAdded> = BuddyAdded

  /**
   * Reads and writes each buddy
   */
  private readonly entry: BuddyEntry = new BuddyEntry()

  /**
   * Reads the new buddy
   * @param body the message body
   */
  public read(body: XmlReader): BuddyAdded {
    return BuddyAdded.of(this.entry.read(body.child('b')))
  }

  /**
   * Writes the b element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: BuddyAdded, body: XmlWriter): void {
    body.attribute('r', -1)
    this.entry.write(packet.buddy, body)
  }
}
