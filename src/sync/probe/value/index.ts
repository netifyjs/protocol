/**
 * Shows field values as short text
 * @class
 */
export class ValueText {
  /**
   * Most characters to show
   */
  private static readonly most: number = 200

  /**
   * Text so far
   */
  private text: string

  /**
   * Objects being written right now
   */
  private readonly open: Set<object>

  /**
   * Starts empty
   */
  private constructor() {
    this.text = ''
    this.open = new Set<object>()
  }

  /**
   * A value as text
   * @param value the value
   */
  public static of(value: unknown): string {
    if (value === undefined) return 'none'
    if (typeof value === 'string') return ValueText.cut(value)

    const writer = new ValueText()
    writer.write(value)
    return ValueText.cut(writer.text)
  }

  /**
   * Whether there's no point in going on
   */
  private get isFull(): boolean {
    return this.text.length > ValueText.most
  }

  /**
   * Writes one value
   * @param value the value
   */
  private write(value: unknown): void {
    if (typeof value === 'string') {
      this.text += JSON.stringify(value.slice(0, ValueText.most))
    } else if (typeof value === 'bigint') {
      this.text += `"${value.toString()}"`
    } else if (typeof value === 'function') {
      this.text += 'function'
    } else if (typeof value === 'object' && value !== null) {
      this.writeObject(value)
    } else {
      this.text += String(value)
    }
  }

  /**
   * Writes an object of any kind
   * @param value the object
   */
  private writeObject(value: object): void {
    if (value instanceof Uint8Array) {
      this.text += `"${String(value.length)} bytes"`
      return
    }

    if (value instanceof Date) {
      this.text += Number.isNaN(value.getTime())
        ? 'invalid date'
        : `"${value.toISOString()}"`
      return
    }

    if (this.open.has(value)) {
      this.text += 'circular'
      return
    }

    this.open.add(value)
    if (Array.isArray(value) || value instanceof Set) {
      this.writeList(value as Iterable<unknown>)
    } else if (value instanceof Map) {
      this.writePairs(value as Iterable<[unknown, unknown]>)
    } else {
      this.writePairs(ValueText.fields(value))
    }

    this.open.delete(value)
  }

  /**
   * Writes values in a row
   * @param values the values
   */
  private writeList(values: Iterable<unknown>): void {
    let isFirst = true
    this.text += '['
    for (const value of values) {
      if (this.isFull) return
      if (!isFirst) this.text += ','

      isFirst = false
      this.write(value)
    }

    this.text += ']'
  }

  /**
   * Writes values by name
   * @param pairs each name and value
   */
  private writePairs(pairs: Iterable<[unknown, unknown]>): void {
    let isFirst = true
    this.text += '{'
    for (const [name, value] of pairs) {
      if (this.isFull) return
      if (!isFirst) this.text += ','

      isFirst = false
      this.write(name)
      this.text += ':'
      this.write(value)
    }

    this.text += '}'
  }

  /**
   * Fields of a plain object
   * @param value the object
   */
  private static *fields(value: object): IterableIterator<[string, unknown]> {
    for (const name in value) {
      if (!Object.hasOwn(value, name)) continue

      yield [name, (value as Record<string, unknown>)[name]]
    }
  }

  /**
   * Shortens text that's too long
   * @param text the text
   */
  private static cut(text: string): string {
    return text.length > ValueText.most
      ? `${text.slice(0, ValueText.most)}…`
      : text
  }
}
