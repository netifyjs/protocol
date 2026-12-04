import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { JoinAccepted } from '../../../packet/join/accepted/index.ts'
import type { User } from '../../../user/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import { UserEntry } from '../../entry/user/index.ts'
import { VariableEntries } from '../../entry/variables/index.ts'
import type { SystemFormat } from '../../system/index.ts'

/**
 * The joinOK message
 * @class
 */
export class JoinAcceptedFormat implements SystemFormat<JoinAccepted> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'joinOK'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<JoinAccepted> = JoinAccepted

  /**
   * Reads and writes each user
   */
  private readonly user: UserEntry = new UserEntry()

  /**
   * Reads and writes the room's variables
   */
  private readonly variables: VariableEntries = new VariableEntries()

  /**
   * Reads the seat, room variables and user list
   * @param body the message body
   */
  public read(body: XmlReader): JoinAccepted {
    const users: User[] = []
    for (const node of body.child('uLs').children('u')) {
      users.push(this.user.read(node))
    }

    return JoinAccepted.of(
      body.integer('r', -1),
      body.child('pid').integer('id', -1),
      this.variables.read(body.child('vars')),
      users,
    )
  }

  /**
   * Writes the seat, room variables and user list
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: JoinAccepted, body: XmlWriter): void {
    body
      .attribute('r', packet.room)
      .open('pid')
      .attribute('id', packet.playerId)
      .close()
    this.variables.write(packet.variables, body)

    body.open('uLs').attribute('r', packet.room)
    for (const user of packet.users) {
      this.user.write(user, body)
    }

    body.end()
  }
}
