import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { RandomKeyRequest } from '../../../packet/key/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The rndK message from a client
 * @class
 */
export class RandomKeyRequestFormat implements SystemFormat<RandomKeyRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'rndK'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<RandomKeyRequest> = RandomKeyRequest

  /**
   * Nothing to read past the room
   * @param body the message body
   */
  public read(body: XmlReader): RandomKeyRequest {
    return RandomKeyRequest.of(body.integer('r', -1))
  }

  /**
   * Writes an empty body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: RandomKeyRequest, body: XmlWriter): void {
    body.attribute('r', packet.room)
  }
}
