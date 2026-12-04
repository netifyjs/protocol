import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { BecameSpectator } from '../../../../packet/seat/spectator/notice/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The swPl message from the server
 * @class
 */
export class BecameSpectatorFormat implements SystemFormat<BecameSpectator> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'swPl'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<BecameSpectator> = BecameSpectator

  /**
   * Reads the seat and who left it
   * @param body the message body
   */
  public read(body: XmlReader): BecameSpectator {
    const seat = body.child('pid')

    return BecameSpectator.of(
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
  public write(packet: BecameSpectator, body: XmlWriter): void {
    body
      .attribute('r', packet.room)
      .open('pid')
      .attribute('id', packet.playerId)
    if (packet.user !== null) body.attribute('u', packet.user)

    body.close()
  }
}
