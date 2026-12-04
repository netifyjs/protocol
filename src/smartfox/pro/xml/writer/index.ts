import { Entities } from '../../entity/index.ts'

/**
 * Builds XML one element at a time, escaping as it goes
 * @class
 */
export class XmlWriter {
  /**
   * Shared by every writer
   */
  private static readonly entities: Entities = new Entities()

  /**
   * The XML written so far
   */
  private out: string

  /**
   * Names of the elements still open
   */
  private readonly path: string[]

  /**
   * True while the newest start tag can still take attributes
   */
  private pending: boolean

  /**
   * Starts empty
   */
  public constructor() {
    this.out = ''
    this.path = []
    this.pending = false
  }

  /**
   * Starts an element
   * @param name its tag
   */
  public open(name: string): this {
    this.seal()
    this.out += `<${name}`
    this.path.push(name)
    this.pending = true

    return this
  }

  /**
   * Adds an attribute to the element just opened
   * @param name attribute name
   * @param value text, a number, or a boolean written as 1 or 0
   */
  public attribute(name: string, value: string | number | boolean): this {
    const text =
      typeof value === 'string'
        ? XmlWriter.entities.encode(value)
        : typeof value === 'number'
          ? String(value)
          : value
            ? '1'
            : '0'
    this.out += ` ${name}='${text}'`

    return this
  }

  /**
   * Adds escaped text to the open element
   * @param value plain text
   */
  public text(value: string): this {
    this.seal()
    this.out += XmlWriter.entities.encode(value)

    return this
  }

  /**
   * Adds text to the open element inside CDATA
   * @param value plain text
   */
  public cdata(value: string): this {
    const safe = value.includes(']]>')
      ? value.split(']]>').join(']]]]><![CDATA[>')
      : value
    this.seal()
    this.out += `<![CDATA[${safe}]]>`

    return this
  }

  /**
   * Adds entity encoded text inside CDATA, the way clients send chat
   * @param value plain text
   */
  public encoded(value: string): this {
    return this.cdata(XmlWriter.entities.encode(value))
  }

  /**
   * Ends the open element, self closing it if it's empty
   */
  public close(): this {
    const name = this.path.pop()
    if (name === undefined) return this

    this.out += this.pending ? ' />' : `</${name}>`
    this.pending = false

    return this
  }

  /**
   * Ends the open element with a full closing tag
   */
  public end(): this {
    this.seal()

    return this.close()
  }

  /**
   * Hands back the XML and starts over
   */
  public finish(): string {
    while (this.path.length > 0) {
      this.close()
    }

    const text = this.out
    this.out = ''

    return text
  }

  /**
   * Closes the newest start tag
   */
  private seal(): void {
    if (!this.pending) return

    this.out += '>'
    this.pending = false
  }
}
