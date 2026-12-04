import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { BuddyVariablesRequest } from '../../../packet/buddy/variables/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The setBvars message
 * @class
 */
export class BuddyVariablesRequestFormat implements SystemFormat<BuddyVariablesRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'setBvars'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BuddyVariablesRequest> =
    BuddyVariablesRequest

  /**
   * Reads the variables being set
   * @param body the message body
   */
  public read(body: XmlReader): BuddyVariablesRequest {
    const variables = new Map<string, string>()
    for (const entry of body.child('vars').children('var')) {
      variables.set(entry.attribute('n'), entry.text())
    }

    return BuddyVariablesRequest.of(variables)
  }

  /**
   * Writes the vars element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: BuddyVariablesRequest, body: XmlWriter): void {
    body.attribute('r', -1).open('vars')
    for (const [name, value] of packet.variables) {
      body.open('var').attribute('n', name).cdata(value).close()
    }

    body.end()
  }
}
