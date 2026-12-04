import type { ObjectRecord, ObjectValue } from '../../../object/index.ts'
import { XmlReader, XmlWriter } from '../../../xml/index.ts'

/**
 * The dataObj XML behind extension messages
 * @class
 */
export class ObjectEntry {
  /**
   * What an array index looks like as a key
   */
  private static readonly index: RegExp = /^\d+$/

  /**
   * Builds the dataObj text
   */
  private readonly writer: XmlWriter

  /**
   * Sets up its own writer
   */
  public constructor() {
    this.writer = new XmlWriter()
  }

  /**
   * The dataObj XML for a value
   * @param value an object or an array
   */
  public encode(value: ObjectRecord | ObjectValue[]): string {
    this.writer.open('dataObj')
    this.members(value)

    return this.writer.end().finish()
  }

  /**
   * The object inside some dataObj XML
   * @param text the dataObj element as text
   */
  public decode(text: string): ObjectRecord {
    const record = Object.create(null) as ObjectRecord
    const root = XmlReader.parse(text)
    if (root !== null) this.fill(root, record)

    return record
  }

  /**
   * Writes everything inside an object or an array
   * @param value the container
   */
  private members(value: ObjectRecord | ObjectValue[]): void {
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index++) {
        this.member(String(index), value[index] ?? null)
      }

      return
    }

    for (const key of Object.keys(value)) {
      this.member(key, value[key] ?? null)
    }
  }

  /**
   * Writes one named value
   * @param key its name, or its index in an array
   * @param value what it holds
   */
  private member(key: string, value: ObjectValue): void {
    const writer = this.writer

    if (value !== null && typeof value === 'object') {
      writer
        .open('obj')
        .attribute('t', Array.isArray(value) ? 'a' : 'o')
        .attribute('o', key)
      this.members(value)
      writer.end()
      return
    }

    writer.open('var').attribute('n', key)
    if (value === null) writer.attribute('t', 'x')
    else if (typeof value === 'boolean') {
      writer.attribute('t', 'b').text(value ? '1' : '0')
    } else if (typeof value === 'number') {
      writer.attribute('t', 'n').text(String(value))
    } else writer.attribute('t', 's').text(value)

    writer.end()
  }

  /**
   * Reads an element's children into an object or an array
   * @param node the dataObj or obj element
   * @param target where the values go
   */
  private fill(node: XmlReader, target: ObjectRecord | ObjectValue[]): void {
    for (const child of node.elements()) {
      if (child.name === 'var') {
        this.put(target, child.attribute('n'), this.plain(child))
        continue
      }

      if (child.name !== 'obj') continue
      const nested = this.container(child)
      this.fill(child, nested)
      this.put(target, child.attribute('o'), nested)
    }
  }

  /**
   * An empty array for numbered values, or an empty object
   * @param node the obj element
   */
  private container(node: XmlReader): ObjectRecord | ObjectValue[] {
    const numbered =
      node.attribute('t') === 'a' &&
      node
        .elements()
        .every((child: XmlReader): boolean =>
          ObjectEntry.index.test(
            child.attribute(child.name === 'var' ? 'n' : 'o'),
          ),
        )

    return numbered ? [] : (Object.create(null) as ObjectRecord)
  }

  /**
   * Stores a value under a key or an array index
   * @param target the container
   * @param key a name, or an index as text
   * @param value what to store
   */
  private put(
    target: ObjectRecord | ObjectValue[],
    key: string,
    value: ObjectValue,
  ): void {
    if (!Array.isArray(target)) {
      target[key] = value
      return
    }

    const index = Number(key)
    if (Number.isInteger(index) && index >= 0 && index < 65_536) {
      target[index] = value
    }
  }

  /**
   * The typed value of a var element
   * @param node the var element
   */
  private plain(node: XmlReader): ObjectValue {
    switch (node.attribute('t')) {
      case 'b':
        return node.text() !== '0'
      case 'n':
        return Number(node.text())
      case 's':
        return node.decoded()
      default:
        return null
    }
  }
}
