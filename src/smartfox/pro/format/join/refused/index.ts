import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { JoinRefused } from '../../../packet/join/refused/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The joinKO message
 * @class
 */
export class JoinRefusedFormat implements SystemFormat<JoinRefused> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'joinKO'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<JoinRefused> = JoinRefused

  /**
   * Reads why the join failed
   * @param body the message body
   */
  public read(body: XmlReader): JoinRefused {
    return JoinRefused.of(body.child('error').attribute('msg'))
  }

  /**
   * Writes the reason
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: JoinRefused, body: XmlWriter): void {
    body.attribute('r', 0).open('error').attribute('msg', packet.reason).close()
  }
}
