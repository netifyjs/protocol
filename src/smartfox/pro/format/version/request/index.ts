import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { VersionRequest } from '../../../packet/version/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The verChk message a client opens with
 * @class
 */
export class VersionRequestFormat implements SystemFormat<VersionRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'verChk'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<VersionRequest> = VersionRequest

  /**
   * Pulls the version out of the ver element
   * @param body the message body
   */
  public read(body: XmlReader): VersionRequest {
    return VersionRequest.of(body.child('ver').integer('v', 0))
  }

  /**
   * Writes the ver element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: VersionRequest, body: XmlWriter): void {
    body.attribute('r', 0).open('ver').attribute('v', packet.version).close()
  }
}
