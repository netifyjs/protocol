import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { RoomAdded } from '../../../packet/create/added/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'
import { Room } from '../../../room/index.ts'
import { VariableEntries } from '../../entry/variables/index.ts'

/**
 * The roomAdd message
 * @class
 */
export class RoomAddedFormat implements SystemFormat<RoomAdded> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'roomAdd'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<RoomAdded> = RoomAdded

  /**
   * Reads and writes the room's variables
   */
  private readonly variables: VariableEntries = new VariableEntries()

  /**
   * Reads the new room
   * @param body the message body
   */
  public read(body: XmlReader): RoomAdded {
    const node = body.child('rm')
    const room = Room.of(
      node.integer('id', -1),
      node.child('name').text(),
      node.integer('max', 0),
    )
    room.maxSpectators = node.integer('spec', 0)
    room.temporary = node.flag('temp')
    room.game = node.flag('game')
    room.locked = node.flag('priv')
    room.limbo = node.flag('limbo')

    for (const [name, value] of this.variables.read(node.child('vars'))) {
      room.variables.set(name, value)
    }

    return RoomAdded.of(room)
  }

  /**
   * Writes the rm element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: RoomAdded, body: XmlWriter): void {
    const room = packet.room

    body
      .attribute('r', 0)
      .open('rm')
      .attribute('id', room.id)
      .attribute('max', room.maxUsers)
      .attribute('spec', room.maxSpectators)
      .attribute('temp', room.temporary)
      .attribute('game', room.game)
      .attribute('priv', room.locked)
      .attribute('limbo', room.limbo)
      .open('name')
      .cdata(room.name)
      .close()
    this.variables.write(room.variables, body)
    body.close()
  }
}
