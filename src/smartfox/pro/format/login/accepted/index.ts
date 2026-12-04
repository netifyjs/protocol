import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { LoginAccepted } from '../../../packet/login/accepted/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The logOK message
 * @class
 */
export class LoginAcceptedFormat implements SystemFormat<LoginAccepted> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'logOK'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<LoginAccepted> = LoginAccepted

  /**
   * Reads who the server says the client is
   * @param body the message body
   */
  public read(body: XmlReader): LoginAccepted {
    const login = body.child('login')

    return LoginAccepted.of(
      login.integer('id', -1),
      login.attribute('n'),
      login.flag('mod'),
    )
  }

  /**
   * Writes the login element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: LoginAccepted, body: XmlWriter): void {
    body
      .attribute('r', 0)
      .open('login')
      .attribute('id', packet.id)
      .attribute('mod', packet.moderator)
      .attribute('n', packet.name)
      .close()
  }
}
