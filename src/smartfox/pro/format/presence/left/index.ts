import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { UserLeft } from '../../../packet/presence/left/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The userGone message
 * @class
 */
export class UserLeftFormat implements SystemFormat<UserLeft> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'userGone'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<UserLeft> = UserLeft

  /**
   * Reads who left
   * @param body the message body
   */
  public read(body: XmlReader): UserLeft {
    return UserLeft.of(
      body.integer('r', -1),
      body.child('user').integer('id', -1),
    )
  }

  /**
   * Writes the user element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: UserLeft, body: XmlWriter): void {
    body
      .attribute('r', packet.room)
      .open('user')
      .attribute('id', packet.user)
      .close()
  }
}
