import { randomUUID } from 'node:crypto'

import {
  WebHookConfiguration,
  type WebHookSettings,
} from '../../hooks/settings/index.ts'
import type { WebRpcService } from '../../rpc/service/index.ts'

/**
 * How a Game Server is set up, with the stock server's values by default
 */
export type GameSettings = {
  /**
   * Id the Master knows the server by, a fresh GUID by default
   */
  readonly id?: string

  /**
   * Public IPv4 address, 127.0.0.1 by default
   */
  readonly address?: string

  /**
   * Public IPv6 address, none by default
   */
  readonly addressV6?: string | null

  /**
   * Public host name, none by default
   */
  readonly hostname?: string | null

  /**
   * UDP port clients reach, 5056 by default, null for none
   */
  readonly udpPort?: number | null

  /**
   * TCP port clients reach, 4531 by default, null for none
   */
  readonly tcpPort?: number | null

  /**
   * WebSocket port clients reach, 9091 by default, null for none
   */
  readonly webSocketPort?: number | null

  /**
   * Secure WebSocket port clients reach, 19091 by default, null for none
   */
  readonly secureWebSocketPort?: number | null

  /**
   * Transport ids the server takes, every one by default
   */
  readonly protocols?: readonly number[] | null

  /**
   * Place in the Master's filling order, 0 by default
   */
  readonly priority?: number

  /**
   * Connected clients that count as a full server, 0 for no limit
   */
  readonly peerCapacity?: number

  /**
   * Quiet time in ms before a TCP or WebSocket client is dropped, 10000 by default
   */
  readonly inactivityTimeout?: number

  /**
   * Wait in ms before a scheduled disconnect, 3000 by default
   */
  readonly disconnectDelay?: number

  /**
   * Longest an empty room may ask to stay in ms, 60000 by default
   */
  readonly maxEmptyRoomTtl?: number

  /**
   * Most events a room caches, 10000 by default
   */
  readonly eventCacheLimit?: number

  /**
   * Most slices a room cache has, 1000 by default
   */
  readonly sliceLimit?: number

  /**
   * Most events the actors of a room cache, 10000 by default
   */
  readonly actorEventCacheLimit?: number

  /**
   * Forwarded operations a room takes per second, 0 for no limit
   */
  readonly httpForwardLimit?: number

  /**
   * Whether a room event is encoded once for the TCP clients that read the same bytes, true by default
   */
  readonly sharedFrames?: boolean

  /**
   * Runs WebRPC calls, none by default
   */
  readonly rpc?: WebRpcService

  /**
   * WebHooks every room calls, none by default
   */
  readonly hooks?: WebHookSettings

  /**
   * Most WebRPC calls a client makes per second, 0 for no limit
   */
  readonly webRpcHttpCallsLimit?: number

  /**
   * Whether clients may ask for a room's debug text, off by default
   */
  readonly allowDebugGame?: boolean

  /**
   * Whether clients must use an encrypted transport, off by default
   */
  readonly requireSecureConnection?: boolean

  /**
   * Seconds without data before a room drops a client, 0 for never
   */
  readonly lastTouchLimit?: number

  /**
   * Hours without an operation before a room drops a client, 24 by default
   */
  readonly noActivityLimit?: number

  /**
   * Ms between checks of every room's clients, 60000 by default
   */
  readonly checkInterval?: number
}

/**
 * The settings of a Game Server with every default filled in
 * @class
 */
export class GameConfiguration {
  /**
   * Load levels the Master counts in
   */
  public static readonly LOAD_LEVELS: number = 10

  /**
   * Id the Master knows the server by
   */
  public readonly id: string

  /**
   * Public IPv4 address
   */
  public readonly address: string

  /**
   * Public IPv6 address, or null
   */
  public readonly addressV6: string | null

  /**
   * Public host name, or null
   */
  public readonly hostname: string | null

  /**
   * UDP port clients reach, or null
   */
  public readonly udpPort: number | null

  /**
   * TCP port clients reach, or null
   */
  public readonly tcpPort: number | null

  /**
   * WebSocket port clients reach, or null
   */
  public readonly webSocketPort: number | null

  /**
   * Secure WebSocket port clients reach, or null
   */
  public readonly secureWebSocketPort: number | null

  /**
   * Transport ids the server takes, or null
   */
  public readonly protocols: readonly number[] | null

  /**
   * Place in the Master's filling order
   */
  public readonly priority: number

  /**
   * Connected clients that count as a full server, or 0
   */
  public readonly peerCapacity: number

  /**
   * Quiet time in ms before a TCP or WebSocket client is dropped
   */
  public readonly inactivityTimeout: number

  /**
   * Wait in ms before a scheduled disconnect
   */
  public readonly disconnectDelay: number

  /**
   * Longest an empty room may ask to stay in ms
   */
  public readonly maxEmptyRoomTtl: number

  /**
   * Most events a room caches
   */
  public readonly eventCacheLimit: number

  /**
   * Most slices a room cache has
   */
  public readonly sliceLimit: number

  /**
   * Most events the actors of a room cache
   */
  public readonly actorEventCacheLimit: number

  /**
   * Forwarded operations a room takes per second, or 0
   */
  public readonly httpForwardLimit: number

  /**
   * Whether a room event is encoded once for the TCP clients that read the same bytes
   */
  public readonly sharedFrames: boolean

  /**
   * Runs WebRPC calls, or null
   */
  public readonly rpc: WebRpcService | null

  /**
   * WebHooks every room calls, or null
   */
  public readonly hooks: WebHookConfiguration | null

  /**
   * Most WebRPC calls a client makes per second, or 0
   */
  public readonly webRpcHttpCallsLimit: number

  /**
   * Whether clients may ask for a room's debug text
   */
  public readonly allowDebugGame: boolean

  /**
   * Whether clients must use an encrypted transport
   */
  public readonly requireSecureConnection: boolean

  /**
   * Seconds without data before a room drops a client, or 0
   */
  public readonly lastTouchLimit: number

  /**
   * Hours without an operation before a room drops a client
   */
  public readonly noActivityLimit: number

  /**
   * Ms between checks of every room's clients
   */
  public readonly checkInterval: number

  /**
   * @param settings what the caller chose
   */
  private constructor(settings: GameSettings) {
    this.id = settings.id ?? randomUUID()
    this.address = settings.address ?? '127.0.0.1'
    this.addressV6 = settings.addressV6 ?? null
    this.hostname = settings.hostname ?? null
    this.udpPort = settings.udpPort === undefined ? 5056 : settings.udpPort
    this.tcpPort = settings.tcpPort === undefined ? 4531 : settings.tcpPort
    this.webSocketPort =
      settings.webSocketPort === undefined ? 9091 : settings.webSocketPort
    this.secureWebSocketPort =
      settings.secureWebSocketPort === undefined
        ? 19_091
        : settings.secureWebSocketPort
    this.protocols = settings.protocols ?? null
    this.priority = settings.priority ?? 0
    this.peerCapacity = settings.peerCapacity ?? 0
    this.inactivityTimeout = settings.inactivityTimeout ?? 10_000
    this.disconnectDelay = settings.disconnectDelay ?? 3000
    this.maxEmptyRoomTtl = settings.maxEmptyRoomTtl ?? 60_000
    this.eventCacheLimit = settings.eventCacheLimit ?? 10_000
    this.sliceLimit = settings.sliceLimit ?? 1000
    this.actorEventCacheLimit = settings.actorEventCacheLimit ?? 10_000
    this.httpForwardLimit = settings.httpForwardLimit ?? 0
    this.sharedFrames = settings.sharedFrames ?? true
    this.rpc = settings.rpc ?? null
    this.hooks =
      settings.hooks === undefined
        ? null
        : WebHookConfiguration.of(settings.hooks)
    this.webRpcHttpCallsLimit = settings.webRpcHttpCallsLimit ?? 0
    this.allowDebugGame = settings.allowDebugGame ?? false
    this.requireSecureConnection = settings.requireSecureConnection ?? false
    this.lastTouchLimit = settings.lastTouchLimit ?? 0
    this.noActivityLimit = settings.noActivityLimit ?? 24
    this.checkInterval = settings.checkInterval ?? 60_000
  }

  /**
   * Settings with the stock values where nothing was chosen
   * @param settings what the caller chose
   */
  public static of(settings: GameSettings = {}): GameConfiguration {
    return new GameConfiguration(settings)
  }
}
