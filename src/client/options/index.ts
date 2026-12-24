import type { ClientReconnectOptions } from '../reconnect/index.ts'

/**
 * Settings every protocol client takes
 */
export type ClientOptions = {
  /**
   * Reconnect behaviour after unexpected disconnects
   */
  readonly reconnect?: ClientReconnectOptions | boolean

  /**
   * Default RPC timeout in ms, 5000 by default
   */
  readonly rpcTimeout?: number

  /**
   * Most requests in flight at once, 1024 by default
   */
  readonly maxPendingRpc?: number

  /**
   * Turns the host and port of a move into an address
   * @param host target host
   * @param port target port
   */
  readonly resolveShardUrl?: (host: string, port: number) => string

  /**
   * Whether moves may lead to another host, false by default
   */
  readonly allowCrossHostMove?: boolean

  /**
   * Whether moves may drop encryption, false by default
   */
  readonly allowDowngrade?: boolean
}
