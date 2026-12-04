import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { UserEntered } from '../../../packet/presence/entered/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import { UserEntry } from '../../entry/user/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The uER message
 * @class
 */
export class UserEnteredFormat implements SystemFormat<UserEntered> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'uER'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<UserEntered> = UserEntered

  /**
   * Reads and writes the user
   */
  private readonly user: UserEntry = new UserEntry()

  /**
   * Reads who walked in
   * @param body the message body
   */
  public read(body: XmlReader): UserEntered {
    return UserEntered.of(
      body.integer('r', -1),
      this.user.read(body.child('u')),
    )
  }

  /**
   * Writes the u element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: UserEntered, body: XmlWriter): void {
    body.attribute('r', packet.room)
    this.user.write(packet.user, body)
  }
}
