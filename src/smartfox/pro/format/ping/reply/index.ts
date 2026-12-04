import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { RoundTripReply } from '../../../packet/ping/reply/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The roundTripRes message
 * @class
 */
export class RoundTripReplyFormat implements SystemFormat<RoundTripReply> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'roundTripRes'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<RoundTripReply> = RoundTripReply

  /**
   * Nothing to read past the room
   * @param body the message body
   */
  public read(body: XmlReader): RoundTripReply {
    return RoundTripReply.of(body.integer('r', -1))
  }

  /**
   * Writes an empty body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: RoundTripReply, body: XmlWriter): void {
    body.attribute('r', packet.room)
  }
}
