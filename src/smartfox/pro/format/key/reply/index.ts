import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { RandomKey } from '../../../packet/key/reply/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The rndK message from the server
 * @class
 */
export class RandomKeyFormat implements SystemFormat<RandomKey> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'rndK'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<RandomKey> = RandomKey

  /**
   * Reads the key
   * @param body the message body
   */
  public read(body: XmlReader): RandomKey {
    return RandomKey.of(body.child('k').decoded())
  }

  /**
   * Writes the k element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: RandomKey, body: XmlWriter): void {
    body.attribute('r', -1).open('k').text(packet.key).close()
  }
}
