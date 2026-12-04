import type { ApplicationsConfig } from '../../application/index.ts'
import type { AuthenticationSettings } from '../../authentication/authenticator/index.ts'
import type { TokenSettings } from '../../authentication/keys/index.ts'

/**
 * Ports a Master listens on, by transport
 */
export type MasterPorts = {
  /**
   * Reliable UDP, 5055 by default
   */
  readonly udp?: number

  /**
   * TCP, 4530 by default
   */
  readonly tcp?: number

  /**
   * WebSocket, 9090 by default
   */
  readonly webSocket?: number

  /**
   * WebSocket over TLS, 19090 by default
   */
  readonly secureWebSocket?: number
}

/**
 * One Master a Name Server points clients at
 */
export type NodeConfig = {
  /**
   * Region code clients ask for
   */
  readonly region: string

  /**
   * Cluster inside the region, none by default
   */
  readonly cluster?: string

  /**
   * IPv4 address of the Master
   */
  readonly address: string

  /**
   * IPv6 address of the Master
   */
  readonly addressIpv6?: string

  /**
   * Host name of the Master, needed for WebSocket clients
   */
  readonly hostname?: string

  /**
   * Ports of this Master, 0 or less for the shared ones
   */
  readonly ports?: MasterPorts
}

/**
 * Everything a Name Server is set up with
 */
export type NameServerConfig = {
  /**
   * Masters clients can be sent to
   */
  readonly nodes: readonly NodeConfig[]

  /**
   * Ports of Masters that name none of their own
   */
  readonly ports?: MasterPorts

  /**
   * Keys and lifetime of the tokens it issues
   */
  readonly token: TokenSettings

  /**
   * Which games are let in, any by default
   */
  readonly applications?: ApplicationsConfig

  /**
   * Custom authentication, off by default
   */
  readonly authentication?: AuthenticationSettings

  /**
   * Whether logins have to arrive encrypted, false by default
   */
  readonly requireSecureConnection?: boolean

  /**
   * Encryption modes clients may ask for
   */
  readonly encryptionModes?: readonly number[]

  /**
   * Quiet time before a TCP or WebSocket client is dropped in ms, 10000 by default
   */
  readonly inactivityTimeout?: number

  /**
   * Longest message in bytes, 512000 by default
   */
  readonly maxMessageSize?: number

  /**
   * Shortest wait before a failed login is hung up on in ms, 3000 by default
   */
  readonly minDisconnectTime?: number

  /**
   * Longest wait before a failed login is hung up on in ms, 10000 by default
   */
  readonly maxDisconnectTime?: number

  /**
   * Reads the clock in ms
   */
  readonly clock?: () => number

  /**
   * Draws a number from 0 up to 1
   */
  readonly random?: () => number
}
