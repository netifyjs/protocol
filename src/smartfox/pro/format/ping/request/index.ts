import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { RoundTripRequest } from '../../../packet/ping/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The roundTrip message
 * @class
 */
export class RoundTripRequestFormat implements SystemFormat<RoundTripRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'roundTrip'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<RoundTripRequest> = RoundTripRequest

  /**
   * Nothing to read past the room
   * @param body the message body
   */
  public read(body: XmlReader): RoundTripRequest {
    return RoundTripRequest.of(body.integer('r', -1))
  }

  /**
   * Writes an empty body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: RoundTripRequest, body: XmlWriter): void {
    body.attribute('r', packet.room)
  }
}
