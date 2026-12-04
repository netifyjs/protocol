/**
 * Where one server listens, as a server tells a client
 * @class
 */
export class ServerEndpoint {
  /**
   * The address as the server gave it
   */
  public readonly address: string

  /**
   * Host name or IP
   */
  public readonly hostname: string

  /**
   * Port number
   */
  public readonly port: number

  /**
   * @param address the address as the server gave it
   * @param hostname host name or IP
   * @param port port number
   */
  private constructor(address: string, hostname: string, port: number) {
    this.address = address
    this.hostname = hostname
    this.port = port
  }

  /**
   * An endpoint from its parts
   * @param hostname host name or IP
   * @param port port number
   */
  public static of(hostname: string, port: number): ServerEndpoint {
    return new ServerEndpoint(`${hostname}:${String(port)}`, hostname, port)
  }

  /**
   * An endpoint from a host and port pair or a WebSocket address
   * @param address what a server answered
   */
  public static parse(address: string): ServerEndpoint {
    const url = ServerEndpoint.url(address)
    const port = Number(url.port)
    if (url.hostname === '' || !Number.isInteger(port) || port <= 0) {
      throw new Error('Address is invalid')
    }

    return new ServerEndpoint(
      address,
      url.hostname.replace(/^\[|\]$/g, ''),
      port,
    )
  }

  /**
   * Whether the host is an IPv6 address
   */
  public get ipv6(): boolean {
    return this.hostname.includes(':')
  }

  /**
   * The address as a WebSocket client dials it
   * @param secure whether TLS wraps the socket
   */
  public socket(secure: boolean): string {
    const host = this.ipv6 ? `[${this.hostname}]` : this.hostname

    return `${secure ? 'wss' : 'ws'}://${host}:${String(this.port)}`
  }

  /**
   * An address read as a URL
   * @param address what a server answered
   */
  private static url(address: string): URL {
    try {
      return new URL(address.includes('://') ? address : `udp://${address}`)
    } catch (cause) {
      throw new Error('Address is invalid', { cause })
    }
  }
}
