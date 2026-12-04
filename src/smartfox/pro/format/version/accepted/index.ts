import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { VersionAccepted } from '../../../packet/version/accepted/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The apiOK message
 * @class
 */
export class VersionAcceptedFormat implements SystemFormat<VersionAccepted> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'apiOK'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<VersionAccepted> = VersionAccepted

  /**
   * Nothing to read past the room
   * @param body the message body
   */
  public read(body: XmlReader): VersionAccepted {
    return VersionAccepted.of(body.integer('r', 0))
  }

  /**
   * Writes an empty body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: VersionAccepted, body: XmlWriter): void {
    body.attribute('r', packet.room)
  }
}
