import { Buddy } from '../../../buddy/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'

/**
 * The b element that describes one buddy
 * @class
 */
export class BuddyEntry {
  /**
   * A buddy out of a b element
   * @param node the b element
   */
  public read(node: XmlReader): Buddy {
    const buddy = Buddy.of(
      node.integer('i', -1),
      node.child('n').decoded(),
      node.flag('s'),
      node.flag('x'),
    )

    for (const [name, value] of this.variables(node.child('vs'))) {
      buddy.variables.set(name, value)
    }

    return buddy
  }

  /**
   * Buddy variables out of a vs or mv element
   * @param node the element holding v elements
   */
  public variables(node: XmlReader): Map<string, string> {
    const variables = new Map<string, string>()
    for (const entry of node.children('v')) {
      variables.set(entry.attribute('n'), entry.decoded())
    }

    return variables
  }

  /**
   * Writes a b element
   * @param buddy who to describe
   * @param writer where it goes
   */
  public write(buddy: Buddy, writer: XmlWriter): void {
    writer
      .open('b')
      .attribute('s', buddy.online)
      .attribute('i', buddy.id)
      .attribute('x', buddy.blocked)
      .open('n')
      .text(buddy.name)
      .close()
      .open('vs')
    for (const [name, value] of buddy.variables) {
      writer.open('v').attribute('n', name).text(value).close()
    }

    writer.end().close()
  }
}
