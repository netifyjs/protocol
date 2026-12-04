import { ConnectionProtocol } from '../../crypto/protocol/index.ts'
import type { MasterPorts, NodeConfig } from '../config/index.ts'

/**
 * One Master with the addresses clients are sent to
 * @class
 */
export class MasterNode {
  /**
   * Port every Master listens on for UDP unless told otherwise
   */
  public static readonly UDP: number = 5055

  /**
   * Port every Master listens on for TCP unless told otherwise
   */
  public static readonly TCP: number = 4530

  /**
   * Port every Master listens on for WebSocket unless told otherwise
   */
  public static readonly WEB_SOCKET: number = 9090

  /**
   * Port every Master listens on for secure WebSocket unless told otherwise
   */
  public static readonly SECURE_WEB_SOCKET: number = 19090

  /**
   * Region code in lower case
   */
  public readonly region: string

  /**
   * Cluster inside the region, or null
   */
  public readonly cluster: string | null

  /**
   * IPv4 addresses by transport
   */
  private readonly plain: Map<number, string>

  /**
   * IPv6 addresses by transport
   */
  private readonly wide: Map<number, string>

  /**
   * Host name addresses by transport
   */
  private readonly named: Map<number, string>

  /**
   * @param config region and addresses of the Master
   * @param shared ports of Masters that name none of their own
   */
  public constructor(config: NodeConfig, shared: MasterPorts = {}) {
    this.region = config.region.toLowerCase()
    this.cluster = config.cluster?.toLowerCase() ?? null
    this.plain = new Map<number, string>()
    this.wide = new Map<number, string>()
    this.named = new Map<number, string>()

    const ports = MasterNode.ports(config.ports ?? {}, shared)
    const ipv6 = config.addressIpv6 ?? null
    const host = config.hostname ?? ''
    for (const transport of [ConnectionProtocol.UDP, ConnectionProtocol.TCP]) {
      const port = String(ports.get(transport) ?? 0)

      this.plain.set(transport, `${config.address}:${port}`)
      if (ipv6 !== null) this.wide.set(transport, `[${ipv6}]:${port}`)
      if (host !== '') this.named.set(transport, `${host}:${port}`)
    }

    if (host === '') return

    for (const [transport, scheme] of [
      [ConnectionProtocol.WEB_SOCKET, 'ws'],
      [ConnectionProtocol.WEB_SOCKET_SECURE, 'wss'],
    ] as const) {
      const address = `${scheme}://${host}:${String(ports.get(transport) ?? 0)}`

      this.plain.set(transport, address)
      if (ipv6 !== null) this.wide.set(transport, address)
    }
  }

  /**
   * The port of each transport
   * @param own ports the Master names itself
   * @param shared ports of Masters that name none of their own
   */
  private static ports(
    own: MasterPorts,
    shared: MasterPorts,
  ): Map<number, number> {
    return new Map<number, number>([
      [
        ConnectionProtocol.UDP,
        MasterNode.port(own.udp, shared.udp, MasterNode.UDP),
      ],
      [
        ConnectionProtocol.TCP,
        MasterNode.port(own.tcp, shared.tcp, MasterNode.TCP),
      ],
      [
        ConnectionProtocol.WEB_SOCKET,
        MasterNode.port(own.webSocket, shared.webSocket, MasterNode.WEB_SOCKET),
      ],
      [
        ConnectionProtocol.WEB_SOCKET_SECURE,
        MasterNode.port(
          own.secureWebSocket,
          shared.secureWebSocket,
          MasterNode.SECURE_WEB_SOCKET,
        ),
      ],
    ])
  }

  /**
   * The first port that's above 0
   * @param own port the Master names itself
   * @param shared port of Masters that name none of their own
   * @param stock port Photon ships with
   */
  private static port(
    own: number | undefined,
    shared: number | undefined,
    stock: number,
  ): number {
    if (own !== undefined && own > 0) return own

    return shared !== undefined && shared > 0 ? shared : stock
  }

  /**
   * Name clients see in the region list
   */
  public get code(): string {
    return this.cluster === null
      ? this.region
      : `${this.region}/${this.cluster}`
  }

  /**
   * The address for a client, or null
   * @param transport transport the client uses for the Master
   * @param ipv6 whether the client came in over IPv6
   * @param hostnames whether the client needs host names
   */
  public endpoint(
    transport: number,
    ipv6: boolean,
    hostnames: boolean,
  ): string | null {
    switch (transport) {
      case ConnectionProtocol.UDP:
      case ConnectionProtocol.TCP:
        if (hostnames) return this.named.get(transport) ?? null

        return this.family(ipv6).get(transport) ?? null
      case ConnectionProtocol.WEB_SOCKET:
      case ConnectionProtocol.WEB_SOCKET_SECURE:
        return this.family(ipv6).get(transport) ?? null
      default:
        throw new Error(
          `No Master server endpoint configured for network protocol ${String(transport)}`,
        )
    }
  }

  /**
   * Addresses of one family
   * @param ipv6 whether the client came in over IPv6
   */
  private family(ipv6: boolean): Map<number, string> {
    return ipv6 ? this.wide : this.plain
  }
}
