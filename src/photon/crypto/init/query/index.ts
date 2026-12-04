/**
 * The loose query string clients put in init requests and WebSocket paths
 * @class
 */
export class InitQuery {
  /**
   * Name of the flag for IPv6 peers
   */
  public static readonly IPV6: string = 'IPv6'

  /**
   * Names and values in order, flags with an empty value
   */
  public readonly fields: ReadonlyMap<string, string>

  /**
   * @param fields names and values in order
   */
  public constructor(fields: ReadonlyMap<string, string>) {
    this.fields = fields
  }

  /**
   * Reads a query string
   * @param text everything after the question mark
   */
  public static parse(text: string): InitQuery {
    const fields = new Map<string, string>()

    for (const part of text.split('&')) {
      if (part === '') continue

      const split = part.indexOf('=')
      if (split === -1) {
        fields.set(part, '')
        continue
      }

      fields.set(part.slice(0, split), part.slice(split + 1))
    }

    return new InitQuery(fields)
  }

  /**
   * Value of a field, or null
   * @param name field to look up
   */
  public get(name: string): string | null {
    return this.fields.get(name) ?? null
  }

  /**
   * Whether a field or flag is present
   * @param name field to look up
   */
  public has(name: string): boolean {
    return this.fields.has(name)
  }

  /**
   * A field as a whole number, or null
   * @param name field to look up
   */
  public integer(name: string): number | null {
    const text = this.fields.get(name)
    if (text === undefined || !/^\d+$/.test(text)) return null

    return Number(text)
  }

  /**
   * The query string with an ampersand after each field
   */
  public text(): string {
    let text = ''

    for (const [name, value] of this.fields) {
      if (name === InitQuery.IPV6) continue
      text += `${name}=${value}&`
    }

    return this.fields.has(InitQuery.IPV6) ? `${text}&${InitQuery.IPV6}` : text
  }
}
