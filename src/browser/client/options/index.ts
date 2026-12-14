import type { BrowserHandshakeOptions } from '../../terms/handshake/index.ts'
import type { BrowserWire } from '../../terms/wire/index.ts'
import type { BrowserSocketConstructor } from '../constructor/index.ts'
import type { BrowserReconnectOptions } from '../reconnect/index.ts'

/**
 * Configuration for ProtocolClient.connect
 */
export type ProtocolClientOptions = {
  /**
   * Browser wire protocol encoding and decoding frames
   */
  readonly protocol: BrowserWire

  /**
   * Optional WebSocket subprotocols passed to the constructor
   */
  readonly protocols?: string | string[]

  /**
   * Reconnect behaviour after unexpected disconnects
   */
  readonly reconnect?: BrowserReconnectOptions | boolean

  /**
   * Optional handshake versions and features negotiated on open
   */
  readonly handshake?: BrowserHandshakeOptions

  /**
   * Default RPC timeout in ms, 5000 by default
   */
  readonly rpcTimeout?: number

  /**
   * Maximum concurrent in-flight RPC requests, 1024 by default
   */
  readonly maxPendingRpc?: number

  /**
   * Maps a shard handoff host and port into a WebSocket URL
   * @param host target host from Move
   * @param port target port from Move
   */
  readonly resolveShardUrl?: (host: string, port: number) => string

  /**
   * Allows default shard handoff to a different host, false by default
   */
  readonly allowCrossHostMove?: boolean

  /**
   * Allows shard handoff from wss to ws, false by default
   */
  readonly allowDowngrade?: boolean

  /**
   * Custom WebSocket constructor, globalThis.WebSocket by default
   */
  readonly webSocket?: BrowserSocketConstructor
}
