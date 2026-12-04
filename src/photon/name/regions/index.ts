import type { MasterPorts, NodeConfig } from '../config/index.ts'
import { MasterNode } from '../node/index.ts'

/**
 * Regions and Master addresses as a region list carries them
 */
export type RegionList = {
  /**
   * Region codes in configuration order
   */
  readonly regions: readonly string[]

  /**
   * The Master address of each region
   */
  readonly addresses: readonly string[]
}

/**
 * Every Master a Name Server knows, by region
 * @class
 */
export class RegionDirectory {
  /**
   * Cluster picked for a region named without one
   */
  public static readonly DEFAULT_CLUSTER: string = 'default'

  /**
   * Every Master in configuration order
   */
  private readonly nodes: readonly MasterNode[]

  /**
   * Draws a number from 0 up to 1
   */
  private readonly random: () => number

  /**
   * @param nodes Masters clients can be sent to
   * @param ports ports of Masters that name none of their own
   * @param random draws a number from 0 up to 1
   */
  public constructor(
    nodes: readonly NodeConfig[],
    ports: MasterPorts = {},
    random: () => number = Math.random,
  ) {
    this.nodes = nodes.map<MasterNode>(
      (node: NodeConfig): MasterNode => new MasterNode(node, ports),
    )
    this.random = random
  }

  /**
   * A Master of a region, or null
   * @param region region code a client asked for
   */
  public find(region: string): MasterNode | null {
    const [code = '', cluster = null] = region.toLowerCase().split('/', 2)
    const local = this.nodes.filter(
      (node: MasterNode): boolean => node.region === code,
    )
    const exact = local.filter((node: MasterNode): boolean =>
      RegionDirectory.within(node, cluster),
    )
    const matching = exact.length === 0 && cluster === null ? local : exact

    return matching[Math.floor(this.random() * matching.length)] ?? null
  }

  /**
   * Every region with an address for a client
   * @param transport transport the client is on
   * @param ipv6 whether the client came in over IPv6
   * @param hostnames whether the client needs host names
   */
  public list(
    transport: number,
    ipv6: boolean,
    hostnames: boolean,
  ): RegionList {
    const regions: string[] = []
    const addresses: string[] = []

    for (const node of this.nodes) {
      const address = node.endpoint(transport, ipv6, hostnames)
      if (address === null) continue

      regions.push(node.code)
      addresses.push(address)
    }

    return { regions, addresses }
  }

  /**
   * Whether a Master belongs to the cluster a client asked for
   * @param node the Master
   * @param cluster cluster part of the region code, or null
   */
  private static within(node: MasterNode, cluster: string | null): boolean {
    if (cluster === '*') return true

    return (
      (node.cluster ?? RegionDirectory.DEFAULT_CLUSTER) ===
      (cluster ?? RegionDirectory.DEFAULT_CLUSTER)
    )
  }
}
