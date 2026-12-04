import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { JoinRoomRequest } from '../../../packet/join/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The joinRoom message
 * @class
 */
export class JoinRoomRequestFormat implements SystemFormat<JoinRoomRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'joinRoom'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<JoinRoomRequest> = JoinRoomRequest

  /**
   * Reads which room and how to join it
   * @param body the message body
   */
  public read(body: XmlReader): JoinRoomRequest {
    const room = body.child('room')

    return JoinRoomRequest.of(
      body.integer('r', -1),
      room.integer('id', -1),
      room.attribute('pwd'),
      room.flag('spec'),
      room.flag('leave'),
      room.integer('old', -1),
    )
  }

  /**
   * Writes the room element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: JoinRoomRequest, body: XmlWriter): void {
    body
      .attribute('r', packet.from)
      .open('room')
      .attribute('id', packet.room)
      .attribute('pwd', packet.password)
      .attribute('spec', packet.spectator)
      .attribute('leave', packet.leave)
      .attribute('old', packet.old)
      .close()
  }
}
