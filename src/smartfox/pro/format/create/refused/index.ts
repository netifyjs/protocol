import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { CreateRoomRefused } from '../../../packet/create/refused/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The createRmKO message
 * @class
 */
export class CreateRoomRefusedFormat implements SystemFormat<CreateRoomRefused> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'createRmKO'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<CreateRoomRefused> = CreateRoomRefused

  /**
   * Reads why the room was not created
   * @param body the message body
   */
  public read(body: XmlReader): CreateRoomRefused {
    return CreateRoomRefused.of(body.child('room').attribute('e'))
  }

  /**
   * Writes the reason
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: CreateRoomRefused, body: XmlWriter): void {
    body.attribute('r', 0).open('room').attribute('e', packet.reason).close()
  }
}
