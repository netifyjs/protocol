import { Room } from '../../../room/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import { VariableEntries } from '../variables/index.ts'

/**
 * The rm element a room list holds for each room
 * @class
 */
export class RoomEntry {
  /**
   * Reads and writes the room's variables
   */
  private readonly variables: VariableEntries

  /**
   * Sets up the variable reader
   */
  public constructor() {
    this.variables = new VariableEntries()
  }

  /**
   * A room out of an rm element
   * @param node the rm element
   */
  public read(node: XmlReader): Room {
    const room = Room.of(
      node.integer('id', -1),
      node.child('n').text(),
      node.integer('maxu', 0),
    )
    room.maxSpectators = node.integer('maxs', 0)
    room.temporary = node.flag('temp')
    room.game = node.flag('game')
    room.locked = node.flag('priv')
    room.limbo = node.flag('lmb')
    room.userCount = node.integer('ucnt', 0)
    room.spectatorCount = node.integer('scnt', 0)

    for (const [name, value] of this.variables.read(node.child('vars'))) {
      room.variables.set(name, value)
    }

    return room
  }

  /**
   * Writes an rm element
   * @param room which room to describe
   * @param writer where it goes
   */
  public write(room: Room, writer: XmlWriter): void {
    writer
      .open('rm')
      .attribute('id', room.id)
      .attribute('maxu', room.maxUsers)
      .attribute('maxs', room.maxSpectators)
      .attribute('temp', room.temporary)
      .attribute('game', room.game)
      .attribute('priv', room.locked)
      .attribute('lmb', room.limbo)
      .attribute('ucnt', room.userCount)
      .attribute('scnt', room.spectatorCount)
      .open('n')
      .cdata(room.name)
      .close()
    this.variables.write(room.variables, writer)
    writer.close()
  }
}
