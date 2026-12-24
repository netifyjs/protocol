import type {
  HttpHeaders,
  ReliableSettings,
  RuntimeTlsOptions,
} from '@netifyjs/netify'

import type { PacketLanes, Protocol } from '../../../protocol/index.ts'
import type { ClientOptions } from '../../options/index.ts'

/**
 * Settings for a client on Bun or Node
 */
export type NativeClientOptions = {
  /**
   * Protocol in the client role
   */
  readonly protocol: Protocol

  /**
   * Milliseconds a connection may take to open, 10000 by default
   */
  readonly connectTimeout?: number

  /**
   * Certificates and checks for `tls:` and `wss:`
   */
  readonly tls?: RuntimeTlsOptions

  /**
   * WebSocket subprotocols to offer
   */
  readonly protocols?: string | string[]

  /**
   * Extra headers on the WebSocket upgrade
   */
  readonly headers?: HttpHeaders

  /**
   * Largest WebSocket message in bytes, as big as a packet gets by default
   */
  readonly maxMessageSize?: number

  /**
   * Settings for `udp:` connections
   */
  readonly reliable?: ReliableSettings

  /**
   * Lane each packet takes on `udp:` connections
   */
  readonly lanes?: PacketLanes
} & ClientOptions
