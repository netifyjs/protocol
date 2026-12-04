import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { BuddyList } from '../../../packet/buddy/list/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'
import { BuddyEntry } from '../../entry/buddy/index.ts'
import type { Buddy } from '../../../buddy/index.ts'

/**
 * The bList message
 * @class
 */
export class BuddyListFormat implements SystemFormat<BuddyList> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'bList'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BuddyList> = BuddyList

  /**
   * Reads and writes each buddy
   */
  private readonly entry: BuddyEntry = new BuddyEntry()

  /**
   * Reads the client's variables and every buddy
   * @param body the message body
   */
  public read(body: XmlReader): BuddyList {
    const buddies: Buddy[] = []
    for (const node of body.child('bList').children('b')) {
      buddies.push(this.entry.read(node))
    }

    return BuddyList.of(this.entry.variables(body.child('mv')), buddies)
  }

  /**
   * Writes the mv and bList elements
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: BuddyList, body: XmlWriter): void {
    body.attribute('r', -1).open('mv')
    for (const [name, value] of packet.variables) {
      body.open('v').attribute('n', name).text(value).close()
    }

    body.end().open('bList')
    for (const buddy of packet.buddies) {
      this.entry.write(buddy, body)
    }

    body.end()
  }
}
