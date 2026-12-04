/**
 * What a client put in the address it upgraded on
 * @class
 */
export class UpgradeQuery {
  /**
   * Reads percent escapes as UTF-8
   */
  private static readonly utf8: TextDecoder = new TextDecoder()

  /**
   * Everything before the question mark
   */
  public readonly path: string

  /**
   * Client library version, or null
   */
  public readonly libversion: string | null

  /**
   * Shifted SDK id, or null
   */
  public readonly sid: number | null

  /**
   * Application the client asked for, or null
   */
  public readonly app: string | null

  /**
   * The client reached the server over IPv6
   */
  public readonly ipv6: boolean

  /**
   * An init request comes as the first message
   */
  public readonly xInit: boolean

  /**
   * @param path everything before the question mark
   * @param values each key with its value
   */
  private constructor(path: string, values: ReadonlyMap<string, string>) {
    const sid = Number.parseInt(values.get('sid') ?? '', 10)

    this.path = path
    this.libversion = values.get('libversion') ?? null
    this.sid = Number.isNaN(sid) ? null : sid
    this.app = values.get('app') ?? UpgradeQuery.segment(path)
    this.ipv6 = values.has('IPv6')
    this.xInit = values.has('xInit')
  }

  /**
   * Reads the path and query of an upgrade request
   * @param uri request target as the client sent it
   */
  public static parse(uri: string): UpgradeQuery {
    const mark = uri.indexOf('?')
    const path = mark === -1 ? uri : uri.slice(0, mark)
    const query = mark === -1 ? '' : uri.slice(mark + 1)

    const values = new Map<string, string>()
    for (const pair of query.split('&')) {
      if (pair === '') continue

      const equals = pair.indexOf('=')
      const key = equals === -1 ? pair : pair.slice(0, equals)
      const value = equals === -1 ? '' : pair.slice(equals + 1)
      if (!values.has(key)) values.set(key, UpgradeQuery.unescape(value))
    }

    return new UpgradeQuery(path, values)
  }

  /**
   * Last part of a path, or null
   * @param path everything before the question mark
   */
  private static segment(path: string): string | null {
    const last = path
      .split('/')
      .findLast((part: string): boolean => part !== '')

    return last === undefined ? null : UpgradeQuery.unescape(last)
  }

  /**
   * Text with its percent escapes decoded
   * @param text a value or a path segment
   */
  private static unescape(text: string): string {
    return text.replace(/(?:%[0-9a-f]{2})+/gi, (run: string): string =>
      UpgradeQuery.utf8.decode(Buffer.from(run.replaceAll('%', ''), 'hex')),
    )
  }
}
