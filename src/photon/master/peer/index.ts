import type { Session } from '../../../dispatch/session/index.ts'
import type { PhotonHashtable } from '../../binary/hashtable/index.ts'
import type { AuthToken } from '../../crypto/token/record/index.ts'
import { JsonKeys } from '../../message/json/keys/index.ts'
import { PhotonPeer } from '../../message/peer/index.ts'
import { CallMeter } from '../../rpc/meter/index.ts'
import type { AppLobby } from '../lobby/index.ts'
import { WellKnownProperties } from '../wellknown/index.ts'

/**
 * How far a client has got with logging in
 */
export const PeerStage = {
  /**
   * Nothing accepted yet
   */
  INITIAL: 0,

  /**
   * Custom authentication is running
   */
  AUTHENTICATING: 1,

  /**
   * Logged in
   */
  AUTHENTICATED: 2,
} as const

/**
 * One of the login stages
 */
export type PeerStageId = (typeof PeerStage)[keyof typeof PeerStage]

/**
 * What a Master remembers about one client connection
 * @class
 */
export class MasterPeer {
  /**
   * The connection
   */
  public readonly session: Session<MasterPeer>

  /**
   * Transport id the client came in on
   */
  public readonly transport: number

  /**
   * Whether the client came in over IPv6
   */
  public readonly ipv6: boolean

  /**
   * Whether the client needs host names
   */
  public readonly hostnames: boolean

  /**
   * How far the login has got
   */
  public stage: PeerStageId

  /**
   * Who the client is, or null
   */
  public userId: string | null

  /**
   * The token the client holds, or null
   */
  public token: AuthToken | null

  /**
   * Lobby the client joined, or null
   */
  public lobby: AppLobby | null

  /**
   * Create and join requests still waiting for an answer
   */
  public concurrentJoins: number

  /**
   * Create and join requests that went through
   */
  public successfulJoins: number

  /**
   * Whether the client gets lobby statistics
   */
  public lobbyStats: boolean

  /**
   * Drops a client that never authenticates, or null
   */
  public noAuth: Timer | null

  /**
   * Drops a client that floods, or null
   */
  public hangUp: Timer | null

  /**
   * Counts its WebRPC calls
   */
  public readonly calls: CallMeter

  /**
   * @param session the connection
   * @param transport transport id the client came in on
   * @param ipv6 whether the client came in over IPv6
   * @param hostnames whether the client needs host names
   */
  public constructor(
    session: Session<MasterPeer>,
    transport: number,
    ipv6: boolean,
    hostnames: boolean,
  ) {
    this.session = session
    this.transport = transport
    this.ipv6 = ipv6
    this.hostnames = hostnames
    this.stage = PeerStage.INITIAL
    this.userId = null
    this.token = null
    this.lobby = null
    this.concurrentJoins = 0
    this.successfulJoins = 0
    this.lobbyStats = false
    this.noAuth = null
    this.hangUp = null
    this.calls = new CallMeter()
  }

  /**
   * Room properties with the byte keys a JSON client can't send
   * @param table properties as the client sent them, or null
   */
  public properties(table: PhotonHashtable | null): PhotonHashtable | null {
    const json = PhotonPeer.of(this.session.channel)?.json ?? false

    return table === null || !json
      ? table
      : JsonKeys.promote(table, JsonKeys.ROOM)
  }

  /**
   * A random join's filter with a JSON client's values in their own types
   * @param table the filter as the client sent it, or null
   */
  public filter(table: PhotonHashtable | null): PhotonHashtable | null {
    const promoted = this.properties(table)
    if (promoted === null || promoted === table) return promoted

    return WellKnownProperties.state(promoted).table
  }

  /**
   * Sends a packet if the connection is still up
   * @param packet what to send
   */
  public send(packet: unknown): void {
    if (this.session.channel.isActive) this.session.send(packet)
  }
}
