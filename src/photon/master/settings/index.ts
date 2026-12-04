import type { ApplicationsConfig } from '../../application/index.ts'
import type { AuthenticationSettings } from '../../authentication/authenticator/index.ts'
import type { TokenSettings } from '../../authentication/keys/index.ts'
import type { WebRpcService } from '../../rpc/service/index.ts'

export type {
  WebRpcCall,
  WebRpcResult,
  WebRpcService,
} from '../../rpc/service/index.ts'

/**
 * Where a Master that isn't the master node sends its clients
 */
export type RedirectConfig = {
  /**
   * Address of the master node
   */
  readonly publicIpAddress: string

  /**
   * Port for TCP clients, 0 by default
   */
  readonly tcp?: number

  /**
   * Port for UDP clients, 0 by default
   */
  readonly udp?: number

  /**
   * Port for WebSocket clients, 0 by default
   */
  readonly webSocket?: number
}

/**
 * How load levels turn into a choice of Game Server
 */
export type LoadBalancerConfig = {
  /**
   * Weight of each load level from 0 to 9
   */
  readonly weights?: readonly number[]

  /**
   * Average level that opens the next priority group, 9 by default
   */
  readonly priorityUpThreshold?: number

  /**
   * Average level that closes a priority group again, one below by default
   */
  readonly priorityDownThreshold?: number
}

/**
 * Everything a Master is set up with, each with Photon's stock default
 */
export type MasterServerConfig = {
  /**
   * Keys and lifetime of tokens, none by default
   */
  readonly token?: TokenSettings

  /**
   * Custom authentication, off by default
   */
  readonly authentication?: AuthenticationSettings

  /**
   * Which games may log in without a token, any by default
   */
  readonly applications?: ApplicationsConfig

  /**
   * Runs WebRPC calls, none by default
   */
  readonly rpc?: WebRpcService

  /**
   * Makes this a redirecting node, off by default
   */
  readonly redirect?: RedirectConfig

  /**
   * Weights and thresholds for picking Game Servers
   */
  readonly loadBalancer?: LoadBalancerConfig

  /**
   * Wait before changed counters go out in ms, 5000 by default
   */
  readonly appStatsPublishInterval?: number

  /**
   * Wait before changed games go out in ms, 1000 by default
   */
  readonly gameChangesPublishInterval?: number

  /**
   * Cap on the game count a lobby join may ask for, 0 by default
   */
  readonly gameListLimit?: number

  /**
   * Most games in a default lobby's list, 500 by default
   */
  readonly limitGameList?: number

  /**
   * Most changed games in one list update, 500 by default
   */
  readonly limitGameListUpdate?: number

  /**
   * Most games a filter query returns, 100 by default
   */
  readonly limitSqlFilterResults?: number

  /**
   * Longest a SQL filter may run in ms, in a process of its own, 0 for no limit by default
   */
  readonly limitSqlFilterTime?: number

  /**
   * Lists without limits and SQL lobbies that send lists, false by default
   */
  readonly useLegacyLobbies?: boolean

  /**
   * Time between lobby statistics in seconds, 120 by default
   */
  readonly lobbyStatsPublishInterval?: number

  /**
   * Most lobbies in one statistics event, 0 by default
   */
  readonly lobbyStatsLimit?: number

  /**
   * Most lobbies there can be, 10000 by default
   */
  readonly lobbiesCountLimit?: number

  /**
   * Most create and join requests one client has open, 3 by default
   */
  readonly maxConcurrentJoinRequests?: number

  /**
   * Most create and join requests one connection gets through, 4 by default
   */
  readonly maxTotalJoinRequests?: number

  /**
   * Time a client has to authenticate in ms, 1200000 by default
   */
  readonly disconnectIfNoAuthInterval?: number

  /**
   * Time a lost Game Server keeps its games in ms, 20000 by default
   */
  readonly contextTtl?: number

  /**
   * Keeps closed persistent games unless 0, 60 by default
   */
  readonly persistentGameExpiryMinute?: number

  /**
   * Time between checks on kept games in minutes, 1 by default
   */
  readonly gameExpiryCheckPeriod?: number

  /**
   * Whether forbidden filter words are let through, true by default
   */
  readonly onlyLogQueryDataErrors?: boolean

  /**
   * Words a filter may not hold
   */
  readonly wrongWordsForQueryData?: readonly string[]

  /**
   * Time a Game Server has to report its games again in ms, 1800000 by default
   */
  readonly replicationFinishCheckInterval?: number

  /**
   * Whether logins have to arrive on a secure connection, false by default
   */
  readonly requireSecureConnection?: boolean

  /**
   * Most WebRPC calls a client makes per second, 0 by default
   */
  readonly webRpcHttpCallsLimit?: number

  /**
   * Time a seat is held for a client on its way in ms, 15000 by default
   */
  readonly joinTimeout?: number

  /**
   * Time between checks on held seats in ms, 7500 by default
   */
  readonly joinTimeoutCheckInterval?: number

  /**
   * Wait before a flooding client is dropped in ms, 3000 by default
   */
  readonly disconnectDelay?: number

  /**
   * Quiet time before a TCP or WebSocket client is dropped in ms, 10000 by default
   */
  readonly inactivityTimeout?: number

  /**
   * Longest message in bytes, 512000 by default
   */
  readonly maxMessageSize?: number

  /**
   * Whether a plain join may start a saved game, false by default
   */
  readonly allowAsyncJoin?: boolean

  /**
   * Reads the clock in ms
   */
  readonly clock?: () => number

  /**
   * Draws a number from 0 up to 1
   */
  readonly random?: () => number
}

/**
 * A Master's settings with every default filled in
 * @class
 */
export class MasterSettings {
  /**
   * Photon's stock list of words a filter may not hold
   */
  public static readonly WRONG_WORDS: readonly string[] = [
    'ALTER',
    'CREATE',
    'DELETE',
    'DROP',
    'EXEC',
    'EXECUTE',
    'INSERT',
    'INSERT INTO',
    'MERGE',
    'SELECT',
    'UPDATE',
    'UNION',
    'UNION ALL',
  ]

  /**
   * Photon's stock weight for each load level
   */
  public static readonly WEIGHTS: readonly number[] = [
    20, 17, 15, 13, 11, 9, 7, 5, 3, 0,
  ]

  /**
   * Keys and lifetime of tokens, or null
   */
  public readonly token: TokenSettings | null

  /**
   * Custom authentication
   */
  public readonly authentication: AuthenticationSettings

  /**
   * Which games may log in without a token
   */
  public readonly applications: ApplicationsConfig

  /**
   * Runs WebRPC calls, or null
   */
  public readonly rpc: WebRpcService | null

  /**
   * Where clients are sent instead of being served, or null
   */
  public readonly redirect: RedirectConfig | null

  /**
   * Weight of each load level from 0 to 9
   */
  public readonly weights: readonly number[]

  /**
   * Average level that opens the next priority group
   */
  public readonly priorityUpThreshold: number

  /**
   * Average level that closes a priority group again
   */
  public readonly priorityDownThreshold: number

  /**
   * Wait before changed counters go out in ms
   */
  public readonly appStatsPublishInterval: number

  /**
   * Wait before changed games go out in ms
   */
  public readonly gameChangesPublishInterval: number

  /**
   * Cap on the game count a lobby join may ask for
   */
  public readonly gameListLimit: number

  /**
   * Most games in a default lobby's list
   */
  public readonly limitGameList: number

  /**
   * Most changed games in one list update
   */
  public readonly limitGameListUpdate: number

  /**
   * Most games a filter query returns
   */
  public readonly limitSqlFilterResults: number

  /**
   * Longest a SQL filter may run in ms, 0 for no limit
   */
  public readonly limitSqlFilterTime: number

  /**
   * Whether lists have no limits and SQL lobbies send lists
   */
  public readonly useLegacyLobbies: boolean

  /**
   * Time between lobby statistics in ms
   */
  public readonly lobbyStatsPublishInterval: number

  /**
   * Most lobbies in one statistics event
   */
  public readonly lobbyStatsLimit: number

  /**
   * Most lobbies there can be
   */
  public readonly lobbiesCountLimit: number

  /**
   * Most create and join requests one client has open
   */
  public readonly maxConcurrentJoinRequests: number

  /**
   * Most create and join requests one connection gets through
   */
  public readonly maxTotalJoinRequests: number

  /**
   * Time a client has to authenticate in ms
   */
  public readonly disconnectIfNoAuthInterval: number

  /**
   * Time a lost Game Server keeps its games in ms
   */
  public readonly contextTtl: number

  /**
   * Whether closed persistent games are kept
   */
  public readonly preservesGames: boolean

  /**
   * Time between checks on kept games in ms
   */
  public readonly gameExpiryCheckPeriod: number

  /**
   * Whether forbidden filter words are let through
   */
  public readonly onlyLogQueryDataErrors: boolean

  /**
   * Words a filter may not hold
   */
  public readonly wrongWordsForQueryData: readonly string[]

  /**
   * Time a Game Server has to report its games again in ms
   */
  public readonly replicationFinishCheckInterval: number

  /**
   * Whether logins have to arrive on a secure connection
   */
  public readonly requireSecureConnection: boolean

  /**
   * Most WebRPC calls a client makes per second
   */
  public readonly webRpcHttpCallsLimit: number

  /**
   * Time a seat is held for a client on its way in ms
   */
  public readonly joinTimeout: number

  /**
   * Time between checks on held seats in ms
   */
  public readonly joinTimeoutCheckInterval: number

  /**
   * Wait before a flooding client is dropped in ms
   */
  public readonly disconnectDelay: number

  /**
   * Quiet time before a TCP or WebSocket client is dropped in ms
   */
  public readonly inactivityTimeout: number

  /**
   * Longest message in bytes
   */
  public readonly maxMessageSize: number

  /**
   * Whether a plain join may start a saved game
   */
  public readonly allowAsyncJoin: boolean

  /**
   * Reads the clock in ms
   */
  public readonly clock: () => number

  /**
   * Draws a number from 0 up to 1
   */
  public readonly random: () => number

  /**
   * @param config what the Master was set up with
   */
  public constructor(config: MasterServerConfig = {}) {
    const changes = config.gameChangesPublishInterval ?? 1000
    const up = config.loadBalancer?.priorityUpThreshold ?? 9
    const period = config.gameExpiryCheckPeriod ?? 1

    this.token = config.token ?? null
    this.authentication = config.authentication ?? {}
    this.applications = config.applications ?? {}
    this.rpc = config.rpc ?? null
    this.redirect = config.redirect ?? null
    this.weights = config.loadBalancer?.weights ?? MasterSettings.WEIGHTS
    this.priorityUpThreshold = up
    this.priorityDownThreshold =
      config.loadBalancer?.priorityDownThreshold ?? up - 1
    this.appStatsPublishInterval = config.appStatsPublishInterval ?? 5000
    this.gameChangesPublishInterval = changes > 0 ? changes : 1000
    this.gameListLimit = config.gameListLimit ?? 0
    this.limitGameList = config.limitGameList ?? 500
    this.limitGameListUpdate = config.limitGameListUpdate ?? 500
    this.limitSqlFilterResults = config.limitSqlFilterResults ?? 100
    this.limitSqlFilterTime = config.limitSqlFilterTime ?? 0
    this.useLegacyLobbies = config.useLegacyLobbies ?? false
    this.lobbyStatsPublishInterval =
      (config.lobbyStatsPublishInterval ?? 120) * 1000
    this.lobbyStatsLimit = config.lobbyStatsLimit ?? 0
    this.lobbiesCountLimit = config.lobbiesCountLimit ?? 10_000
    this.maxConcurrentJoinRequests = config.maxConcurrentJoinRequests ?? 3
    this.maxTotalJoinRequests = config.maxTotalJoinRequests ?? 4
    this.disconnectIfNoAuthInterval =
      config.disconnectIfNoAuthInterval ?? 1_200_000
    this.contextTtl = config.contextTtl ?? 20_000
    this.preservesGames = (config.persistentGameExpiryMinute ?? 60) !== 0
    this.gameExpiryCheckPeriod = period * 60_000
    this.onlyLogQueryDataErrors = config.onlyLogQueryDataErrors ?? true
    this.wrongWordsForQueryData =
      config.wrongWordsForQueryData ?? MasterSettings.WRONG_WORDS
    this.replicationFinishCheckInterval =
      config.replicationFinishCheckInterval ?? 1_800_000
    this.requireSecureConnection = config.requireSecureConnection ?? false
    this.webRpcHttpCallsLimit = config.webRpcHttpCallsLimit ?? 0
    this.joinTimeout = config.joinTimeout ?? 15_000
    this.joinTimeoutCheckInterval = config.joinTimeoutCheckInterval ?? 7500
    this.disconnectDelay = config.disconnectDelay ?? 3000
    this.inactivityTimeout = config.inactivityTimeout ?? 10_000
    this.maxMessageSize = config.maxMessageSize ?? 512_000
    this.allowAsyncJoin = config.allowAsyncJoin ?? false
    this.clock = config.clock ?? Date.now
    this.random = config.random ?? Math.random
  }
}
