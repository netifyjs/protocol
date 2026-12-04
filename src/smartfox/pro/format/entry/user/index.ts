import { User } from '../../../user/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import { VariableEntries } from '../variables/index.ts'

/**
 * The u element that describes someone in a room
 * @class
 */
export class UserEntry {
  /**
   * Reads and writes the user's variables
   */
  private readonly variables: VariableEntries

  /**
   * Sets up the variable reader
   */
  public constructor() {
    this.variables = new VariableEntries()
  }

  /**
   * A user out of a u element
   * @param node the u element
   */
  public read(node: XmlReader): User {
    const user = User.of(
      node.integer('i', -1),
      node.child('n').text(),
      node.flag('m'),
    )
    user.spectator = node.flag('s')
    user.playerId = node.integer('p', -1)

    for (const [name, value] of this.variables.read(node.child('vars'))) {
      user.variables.set(name, value)
    }

    return user
  }

  /**
   * Writes a u element
   * @param user who to describe
   * @param writer where it goes
   */
  public write(user: User, writer: XmlWriter): void {
    writer
      .open('u')
      .attribute('i', user.id)
      .attribute('m', user.moderator)
      .attribute('s', user.spectator)
      .attribute('p', user.playerId)
      .open('n')
      .cdata(user.name)
      .close()
    this.variables.write(user.variables, writer)
    writer.close()
  }
}
