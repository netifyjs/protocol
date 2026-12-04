import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { UserCount } from '../../../packet/presence/count/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The uCount message
 * @class
 */
export class UserCountFormat implements SystemFormat<UserCount> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'uCount'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<UserCount> = UserCount

  /**
   * Reads the counts off the body element
   * @param body the message body
   */
  public read(body: XmlReader): UserCount {
    return UserCount.of(
      body.integer('r', -1),
      body.integer('u', 0),
      body.integer('s', 0),
    )
  }

  /**
   * Writes the counts onto the body element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: UserCount, body: XmlWriter): void {
    body
      .attribute('r', packet.room)
      .attribute('u', packet.users)
      .attribute('s', packet.spectators)
  }
}
