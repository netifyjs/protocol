import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { LogoutRequest } from '../../../packet/logout/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The logout message from a client
 * @class
 */
export class LogoutRequestFormat implements SystemFormat<LogoutRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'logout'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<LogoutRequest> = LogoutRequest

  /**
   * Nothing to read past the room
   * @param body the message body
   */
  public read(body: XmlReader): LogoutRequest {
    return LogoutRequest.of(body.integer('r', -1))
  }

  /**
   * Writes an empty body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: LogoutRequest, body: XmlWriter): void {
    body.attribute('r', packet.room)
  }
}
