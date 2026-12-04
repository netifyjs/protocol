import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { BuddyUpdate } from '../../../packet/buddy/update/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'
import { BuddyEntry } from '../../entry/buddy/index.ts'

/**
 * The bUpd message
 * @class
 */
export class BuddyUpdateFormat implements SystemFormat<BuddyUpdate> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'bUpd'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BuddyUpdate> = BuddyUpdate

  /**
   * Reads and writes each buddy
   */
  private readonly entry: BuddyEntry = new BuddyEntry()

  /**
   * Reads the changed buddy or the error
   * @param body the message body
   */
  public read(body: XmlReader): BuddyUpdate {
    const node = body.child('b')

    return BuddyUpdate.of(
      node.missing ? null : this.entry.read(node),
      body.child('err').decoded(),
    )
  }

  /**
   * Writes the b element or the err element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: BuddyUpdate, body: XmlWriter): void {
    body.attribute('r', -1)
    if (packet.buddy === null) {
      body.open('err').text(packet.error).close()
      return
    }

    this.entry.write(packet.buddy, body)
  }
}
