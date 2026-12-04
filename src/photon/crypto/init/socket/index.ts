import { InitQuery } from '../query/index.ts'

/**
 * What a client puts in the path of its WebSocket request
 * @class
 */
export class SocketInit {
  /**
   * Dotted version of the client library, or null
   */
  public readonly libraryVersion: string | null

  /**
   * Shifted id of the client SDK, or null
   */
  public readonly sdk: number | null

  /**
   * Id of the game, or null
   */
  public readonly application: string | null

  /**
   * Whether the client reached the server over IPv6
   */
  public readonly ipv6: boolean

  /**
   * Whether the first message is an init request with a token
   */
  public readonly init: boolean

  /**
   * @param libraryVersion dotted version of the client library, or null
   * @param sdk shifted id of the client SDK, or null
   * @param application id of the game, or null
   * @param ipv6 whether the client reached the server over IPv6
   * @param init whether the first message is an init request with a token
   */
  public constructor(
    libraryVersion: string | null,
    sdk: number | null,
    application: string | null,
    ipv6: boolean,
    init: boolean,
  ) {
    this.libraryVersion = libraryVersion
    this.sdk = sdk
    this.application = application
    this.ipv6 = ipv6
    this.init = init
  }

  /**
   * Reads the target of a WebSocket request
   * @param target path and query string of the request
   */
  public static parse(target: string): SocketInit {
    const split = target.indexOf('?')
    const query = InitQuery.parse(split === -1 ? '' : target.slice(split + 1))

    return new SocketInit(
      query.get('libversion'),
      query.integer('sid'),
      query.get('app'),
      query.has(InitQuery.IPV6),
      query.has('xInit'),
    )
  }

  /**
   * Path and query string as a client writes them
   */
  public target(): string {
    let text = `/?libversion=${this.libraryVersion ?? ''}&sid=${String(this.sdk ?? 0)}`
    if (this.application !== null) text += `&app=${this.application}`
    if (this.ipv6) text += `&${InitQuery.IPV6}`
    if (this.init) text += '&xInit='

    return text
  }
}
