import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { AutoJoinRequest } from '../../../packet/rooms/auto/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The autoJoin message
 * @class
 */
export class AutoJoinRequestFormat implements SystemFormat<AutoJoinRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'autoJoin'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<AutoJoinRequest> = AutoJoinRequest

  /**
   * Nothing to read past the room
   * @param body the message body
   */
  public read(body: XmlReader): AutoJoinRequest {
    return AutoJoinRequest.of(body.integer('r', -1))
  }

  /**
   * Writes an empty body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: AutoJoinRequest, body: XmlWriter): void {
    body.attribute('r', packet.room)
  }
}
