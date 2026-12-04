import type {
  RoomVariable,
  VariableMap,
  VariableValue,
} from '../../../variable/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'

/**
 * The vars element shared by rooms, users and variable updates
 * @class
 */
export class VariableEntries {
  /**
   * Variables out of a vars element
   * @param vars the vars element
   */
  public read(vars: XmlReader): VariableMap {
    const variables: VariableMap = new Map<string, VariableValue>()

    for (const entry of vars.children('var')) {
      const value = this.valueOf(entry)
      if (value !== undefined) variables.set(entry.attribute('n'), value)
    }

    return variables
  }

  /**
   * Room variables with their flags out of a vars element
   * @param vars the vars element
   */
  public readRoom(vars: XmlReader): RoomVariable[] {
    const variables: RoomVariable[] = []

    for (const entry of vars.children('var')) {
      const value = this.valueOf(entry)
      if (value === undefined) continue

      variables.push({
        name: entry.attribute('n'),
        value,
        locked: entry.flag('pr'),
        persistent: entry.flag('pe'),
      })
    }

    return variables
  }

  /**
   * Writes a vars element
   * @param variables what goes in it
   * @param writer where it goes
   */
  public write(
    variables: ReadonlyMap<string, VariableValue>,
    writer: XmlWriter,
  ): void {
    writer.open('vars')
    for (const [name, value] of variables) {
      writer.open('var').attribute('n', name)
      this.fill(value, writer)
    }

    writer.end()
  }

  /**
   * Writes a vars element the way clients set room variables
   * @param variables what to set
   * @param owned whether the sender takes ownership
   * @param writer where it goes
   */
  public writeRoom(
    variables: readonly RoomVariable[],
    owned: boolean,
    writer: XmlWriter,
  ): void {
    writer.open('vars')
    if (!owned) writer.attribute('so', false)

    for (const variable of variables) {
      writer.open('var').attribute('n', variable.name)
      this.fill(variable.value, writer, variable)
    }

    writer.end()
  }

  /**
   * Finishes a var element with its type, flags and value
   * @param value what the variable holds
   * @param writer positioned inside the var element
   * @param flags room variable flags, or null
   */
  private fill(
    value: VariableValue,
    writer: XmlWriter,
    flags: RoomVariable | null = null,
  ): void {
    writer.attribute('t', this.codeOf(value))
    if (flags !== null) {
      writer.attribute('pr', flags.locked).attribute('pe', flags.persistent)
    }

    const text =
      value === null
        ? ''
        : typeof value === 'boolean'
          ? value
            ? '1'
            : '0'
          : String(value)
    writer.cdata(text).close()
  }

  /**
   * The type letter for a value
   * @param value what the variable holds
   */
  private codeOf(value: VariableValue): string {
    if (value === null) return 'x'
    if (typeof value === 'boolean') return 'b'

    return typeof value === 'number' ? 'n' : 's'
  }

  /**
   * The typed value of a var element, undefined for an unknown type
   * @param entry the var element
   */
  private valueOf(entry: XmlReader): VariableValue | undefined {
    const text = entry.text()

    switch (entry.attribute('t')) {
      case 'b':
        return text === '1'
      case 'n':
        return Number(text)
      case 's':
        return text
      case 'x':
        return null
      default:
        return undefined
    }
  }
}
