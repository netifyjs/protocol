import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { LoginRefused } from '../../../packet/login/refused/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The logKO message
 * @class
 */
export class LoginRefusedFormat implements SystemFormat<LoginRefused> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'logKO'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<LoginRefused> = LoginRefused

  /**
   * Reads why the login failed
   * @param body the message body
   */
  public read(body: XmlReader): LoginRefused {
    return LoginRefused.of(body.child('login').attribute('e'))
  }

  /**
   * Writes the reason
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: LoginRefused, body: XmlWriter): void {
    body.attribute('r', 0).open('login').attribute('e', packet.reason).close()
  }
}
