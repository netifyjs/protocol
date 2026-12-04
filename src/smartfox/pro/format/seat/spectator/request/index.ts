import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { BecomeSpectatorRequest } from '../../../../packet/seat/spectator/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The swPl message
 * @class
 */
export class BecomeSpectatorRequestFormat implements SystemFormat<BecomeSpectatorRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'swPl'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BecomeSpectatorRequest> =
    BecomeSpectatorRequest

  /**
   * Nothing to read past the room
   * @param body the message body
   */
  public read(body: XmlReader): BecomeSpectatorRequest {
    return BecomeSpectatorRequest.of(body.integer('r', -1))
  }

  /**
   * Writes an empty body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: BecomeSpectatorRequest, body: XmlWriter): void {
    body.attribute('r', packet.room)
  }
}
