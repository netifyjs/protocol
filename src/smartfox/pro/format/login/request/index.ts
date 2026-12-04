import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { LoginRequest } from '../../../packet/login/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The login message
 * @class
 */
export class LoginRequestFormat implements SystemFormat<LoginRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'login'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<LoginRequest> = LoginRequest

  /**
   * Reads the zone, name and password
   * @param body the message body
   */
  public read(body: XmlReader): LoginRequest {
    const login = body.child('login')

    return LoginRequest.of(
      login.attribute('z'),
      login.child('nick').text(),
      login.child('pword').text(),
    )
  }

  /**
   * Writes the login element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: LoginRequest, body: XmlWriter): void {
    body
      .attribute('r', 0)
      .open('login')
      .attribute('z', packet.zone)
      .open('nick')
      .cdata(packet.name)
      .close()
      .open('pword')
      .cdata(packet.password)
      .close()
      .close()
  }
}
