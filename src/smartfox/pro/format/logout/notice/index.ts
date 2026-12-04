import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { LoggedOut } from '../../../packet/logout/notice/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The logout message from the server
 * @class
 */
export class LoggedOutFormat implements SystemFormat<LoggedOut> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'logout'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<LoggedOut> = LoggedOut

  /**
   * Nothing to read past the room
   * @param body the message body
   */
  public read(body: XmlReader): LoggedOut {
    return LoggedOut.of(body.integer('r', 0))
  }

  /**
   * Writes an empty body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: LoggedOut, body: XmlWriter): void {
    body.attribute('r', packet.room)
  }
}
