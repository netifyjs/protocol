import { ConnectionProtocol } from '../../crypto/protocol/index.ts'
import type { GameServerInfo } from '../../registry/index.ts'

/**
 * What a Master knows about one Game Server
 * @class
 */
export class GameServerContext {
  /**
   * State of a server that takes new games
   */
  public static readonly NORMAL: number = 0

  /**
   * State of a server that's gone for good
   */
  public static readonly OFFLINE: number = 2

  /**
   * Stays the same across reconnects
   */
  public readonly id: string

  /**
   * What the server last said about itself
   */
  public info: GameServerInfo

  /**
   * Whether the server is connected right now
   */
  public attached: boolean

  /**
   * Removes the server once its grace period is over, or null
   */
  public removal: Timer | null

  /**
   * Ends a replication that never finished, or null
   */
  public watchdog: Timer | null

  /**
   * Players last counted into the application statistics
   */
  public peerCount: number

  /**
   * Games last counted into the application statistics
   */
  public gameCount: number

  /**
   * Players counted from its game reports
   */
  public players: number

  /**
   * Games it has reported
   */
  public games: number

  /**
   * @param info what the server said about itself
   */
  public constructor(info: GameServerInfo) {
    this.id = info.id
    this.info = info
    this.attached = true
    this.removal = null
    this.watchdog = null
    this.peerCount = 0
    this.gameCount = 0
    this.players = 0
    this.games = 0
  }

  /**
   * Load on a scale of ten levels
   */
  public get level(): number {
    const levels = this.info.loadLevels
    if (levels === 0) return 5

    const scaled = Math.floor((this.info.loadLevel * 10) / levels)
    return Math.min(9, Math.max(0, scaled))
  }

  /**
   * Whether new games may be put on the server
   */
  public get selectable(): boolean {
    return this.attached && this.info.state === GameServerContext.NORMAL
  }

  /**
   * Whether clients on a transport can reach the server
   * @param transport transport id of the client
   */
  public supports(transport: number): boolean {
    const protocols = this.info.protocols

    return protocols === null || protocols.includes(transport)
  }

  /**
   * The address a client is sent to, or null
   * @param transport transport id of the client
   * @param ipv6 whether the client came in over IPv6
   * @param hostnames whether the client needs host names
   */
  public address(
    transport: number,
    ipv6: boolean,
    hostnames: boolean,
  ): string | null {
    const address = this.info.addresses[transport]
    if (address === undefined) return null

    if (hostnames || transport === ConnectionProtocol.WEB_SOCKET_SECURE) {
      return address.hostname
    }

    return ipv6 ? address.ipv6 : address.ipv4
  }
}
