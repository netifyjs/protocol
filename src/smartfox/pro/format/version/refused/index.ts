import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { VersionRefused } from '../../../packet/version/refused/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The apiKO message
 * @class
 */
export class VersionRefusedFormat implements SystemFormat<VersionRefused> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'apiKO'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<VersionRefused> = VersionRefused

  /**
   * Nothing to read past the room
   * @param body the message body
   */
  public read(body: XmlReader): VersionRefused {
    return VersionRefused.of(body.integer('r', 0))
  }

  /**
   * Writes an empty body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: VersionRefused, body: XmlWriter): void {
    body.attribute('r', packet.room)
  }
}
