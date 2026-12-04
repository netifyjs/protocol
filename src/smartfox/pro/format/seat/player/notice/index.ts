import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { BecamePlayer } from '../../../../packet/seat/player/notice/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The swSpec message from the server
 * @class
 */
export class BecamePlayerFormat implements SystemFormat<BecamePlayer> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'swSpec'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BecamePlayer> = BecamePlayer

  /**
   * Reads the seat and who took it
   * @param body the message body
   */
  public read(body: XmlReader): BecamePlayer {
    const seat = body.child('pid')

    return BecamePlayer.of(
      body.integer('r', -1),
      seat.integer('id', -1),
      seat.attribute('u') === '' ? null : seat.integer('u', -1),
    )
  }

  /**
   * Writes the pid element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: BecamePlayer, body: XmlWriter): void {
    body
      .attribute('r', packet.room)
      .open('pid')
      .attribute('id', packet.playerId)
    if (packet.user !== null) body.attribute('u', packet.user)

    body.close()
  }
}
