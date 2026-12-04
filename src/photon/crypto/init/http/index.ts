import { InitQuery } from '../query/index.ts'

/**
 * What a client fills in for an init request with a token
 */
export type HttpInitFields = {
  /**
   * Id of the game
   */
  readonly application: string

  /**
   * Dotted version of the client library
   */
  readonly clientVersion: string

  /**
   * Name of the serialisation protocol
   */
  readonly protocol: string

  /**
   * Shifted id of the client SDK
   */
  readonly sdk: number

  /**
   * Whether the server address is IPv6
   */
  readonly ipv6: boolean

  /**
   * Address the client connects to
   */
  readonly host: string

  /**
   * The serialised token
   */
  readonly body: Uint8Array
}

/**
 * The init request shaped like an HTTP POST that carries a token
 * @class
 */
export class HttpInit {
  /**
   * Bytes that end the header block
   */
  private static readonly SEPARATOR: Uint8Array = Buffer.from('\r\n\r\n')

  /**
   * POST or GET
   */
  public readonly method: string

  /**
   * Fields of the query string in order
   */
  public readonly query: InitQuery

  /**
   * Header values by lowercase name
   */
  public readonly headers: ReadonlyMap<string, string>

  /**
   * The serialised token
   */
  public readonly body: Uint8Array

  /**
   * @param method POST or GET
   * @param query fields of the query string in order
   * @param headers header values by lowercase name
   * @param body the serialised token
   */
  private constructor(
    method: string,
    query: InitQuery,
    headers: ReadonlyMap<string, string>,
    body: Uint8Array,
  ) {
    this.method = method
    this.query = query
    this.headers = headers
    this.body = body
  }

  /**
   * Whether an init block starts like this format
   * @param bytes the init as the transport delivered it
   */
  public static matches(bytes: Uint8Array): boolean {
    return bytes[0] === 0x50 || bytes[0] === 0x47
  }

  /**
   * The init a client sends with a token
   * @param fields what the client fills in
   */
  public static of(fields: HttpInitFields): HttpInit {
    const query = new Map<string, string>([
      ['init', ''],
      ['app', fields.application],
      ['clientversion', fields.clientVersion],
      ['protocol', fields.protocol],
      ['sid', String(fields.sdk)],
    ])
    if (fields.ipv6) query.set(InitQuery.IPV6, '')

    const headers = new Map<string, string>([
      ['host', fields.host],
      ['content-length', String(fields.body.length)],
    ])

    return new HttpInit('POST', new InitQuery(query), headers, fields.body)
  }

  /**
   * Reads an init block
   * @param bytes the init as the transport delivered it
   */
  public static parse(bytes: Uint8Array): HttpInit {
    const block = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length)
    const end = block.indexOf(HttpInit.SEPARATOR)
    if (end === -1) throw new Error('Init has no header end')

    const [request = '', ...lines] = block
      .toString('latin1', 0, end)
      .split('\r\n')
    const [method = '', target = '', version = ''] = request.split(' ')
    if (
      (method !== 'POST' && method !== 'GET') ||
      !target.startsWith('/?') ||
      !version.startsWith('HTTP/')
    ) {
      throw new Error('Init request line is invalid')
    }

    const headers = new Map<string, string>()

    for (const line of lines) {
      const split = line.indexOf(':')
      if (split === -1) throw new Error('Init header is invalid')
      headers.set(
        line.slice(0, split).trim().toLowerCase(),
        line.slice(split + 1).trim(),
      )
    }

    const start = end + HttpInit.SEPARATOR.length
    const length = Number(headers.get('content-length') ?? block.length - start)
    if (!Number.isInteger(length) || length < 0) {
      throw new Error('Init content length is invalid')
    }

    if (block.length - start < length) throw new Error('Init body is cut short')

    return new HttpInit(
      method,
      InitQuery.parse(target.slice(2)),
      headers,
      bytes.subarray(start, start + length),
    )
  }

  /**
   * Id of the game, or null
   */
  public application(): string | null {
    return this.query.get('app')
  }

  /**
   * Dotted version of the client library, or null
   */
  public clientVersion(): string | null {
    return this.query.get('clientversion')
  }

  /**
   * Name of the serialisation protocol, or null
   */
  public protocol(): string | null {
    return this.query.get('protocol')
  }

  /**
   * Shifted id of the client SDK, or null
   */
  public sdk(): number | null {
    return this.query.integer('sid')
  }

  /**
   * Whether the client reached the server over IPv6
   */
  public ipv6(): boolean {
    return this.query.has(InitQuery.IPV6)
  }

  /**
   * Address the client connected to, or null
   */
  public host(): string | null {
    return this.headers.get('host') ?? null
  }

  /**
   * The block as it goes on the wire
   */
  public bytes(): Uint8Array {
    const header =
      `${this.method} /?${this.query.text()} HTTP/1.1\r\n` +
      `Host: ${this.host() ?? ''}\r\n` +
      `Content-Length: ${String(this.body.length)}\r\n\r\n`

    return Buffer.concat([Buffer.from(header, 'latin1'), this.body])
  }
}
