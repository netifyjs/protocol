import type { Gateway, Logger, ShardLink, ShardMap } from '@netifyjs/netify'

import type { PlacementRule } from '../../../scale/placement/index.ts'
import type { ApplicationsConfig } from '../../application/index.ts'
import type { AuthenticationSettings } from '../../authentication/authenticator/index.ts'
import type { TokenSettings } from '../../authentication/keys/index.ts'
import type { EnetOptions } from '../../enet/options/index.ts'
import type { Clock } from '../../game/clock/index.ts'
import type { GameSettings } from '../../game/settings/index.ts'
import type { MasterServerConfig } from '../../master/settings/index.ts'
import type { NameServerConfig, NodeConfig } from '../../name/config/index.ts'

/**
 * One of the three servers a Photon deployment is made of
 */
export type RoleName = 'name' | 'master' | 'game'

/**
 * How the workers of one deployment split their ports
 */
export type Layout = 'shared' | 'apart'

/**
 * The port of each transport, null for no listener
 */
export type TransportPorts = {
  /**
   * Reliable UDP
   */
  readonly udp?: number | null

  /**
   * TCP
   */
  readonly tcp?: number | null

  /**
   * WebSocket
   */
  readonly webSocket?: number | null

  /**
   * WebSocket over TLS
   */
  readonly secureWebSocket?: number | null
}

/**
 * Key and certificate of the secure WebSocket listeners
 */
export type TlsSettings = {
  /**
   * Private key as PEM
   */
  readonly key: string

  /**
   * Certificate as PEM
   */
  readonly cert: string
}

/**
 * How the Name Server role is set up
 */
export type NameRoleConfig = Omit<
  NameServerConfig,
  'nodes' | 'ports' | 'token' | 'applications' | 'authentication'
> & {
  /**
   * Ports it listens on, 5058, 4533, 9093 and 19093 by default
   */
  readonly ports?: TransportPorts

  /**
   * Region code of this deployment's Master, eu by default
   */
  readonly region?: string

  /**
   * Cluster name of this deployment's Master, none by default
   */
  readonly cluster?: string

  /**
   * Masters of other deployments clients can be sent to
   */
  readonly nodes?: readonly NodeConfig[]
}

/**
 * How the Master Server role is set up
 */
export type MasterRoleConfig = Omit<
  MasterServerConfig,
  'token' | 'applications' | 'authentication'
> & {
  /**
   * Ports it listens on, 5055, 4530, 9090 and 19090 by default
   */
  readonly ports?: TransportPorts
}

/**
 * How one Game Server is set up
 */
export type GameRoleConfig = Omit<
  GameSettings,
  | 'address'
  | 'addressV6'
  | 'hostname'
  | 'udpPort'
  | 'tcpPort'
  | 'webSocketPort'
  | 'secureWebSocketPort'
> & {
  /**
   * Ports it listens on, 5056, 4531, 9091 and 19091 by default
   */
  readonly ports?: TransportPorts
}

/**
 * How a deployment runs on several workers or machines
 */
export type ScalingConfig = {
  /**
   * Connects the shards
   */
  readonly link: ShardLink

  /**
   * Shared ports or a set per shard, shared by default
   */
  readonly layout?: Layout

  /**
   * Publishes room broadcasts once for every shard
   */
  readonly gateway?: Gateway | null

  /**
   * Shard of each application, a hash of its id by default
   */
  readonly applications?: ShardMap | PlacementRule

  /**
   * Shard of each room behind shared ports, a hash of its name by default
   */
  readonly rooms?: PlacementRule

  /**
   * Goes in front of the link topics Photon uses
   */
  readonly topic?: string
}

/**
 * Everything a Photon deployment is set up with
 */
export type PhotonConfig = {
  /**
   * Keys and lifetime of the tokens every server shares
   */
  readonly token: TokenSettings

  /**
   * Servers this process runs, all three by default
   */
  readonly roles?: readonly RoleName[]

  /**
   * Interface the listeners bind, every one by default
   */
  readonly bind?: string

  /**
   * Public IPv4 address clients are sent to, 127.0.0.1 by default
   */
  readonly address?: string

  /**
   * Public IPv6 address clients are sent to, none by default
   */
  readonly addressV6?: string

  /**
   * Public host name, needed for WebSocket clients
   */
  readonly hostname?: string

  /**
   * Which games are let in, any by default
   */
  readonly applications?: ApplicationsConfig

  /**
   * Custom authentication, off by default
   */
  readonly authentication?: AuthenticationSettings

  /**
   * Key and certificate, needed for secure WebSocket listeners
   */
  readonly tls?: TlsSettings

  /**
   * The Name Server
   */
  readonly name?: NameRoleConfig

  /**
   * The Master Server
   */
  readonly master?: MasterRoleConfig

  /**
   * The Game Servers, one with the stock ports by default
   */
  readonly games?: readonly GameRoleConfig[]

  /**
   * Timing and limits of every reliable UDP listener
   */
  readonly udp?: EnetOptions

  /**
   * Runs the waits of the Game Servers, the wall clock by default
   */
  readonly clock?: Clock

  /**
   * Several workers or machines, one process by default
   */
  readonly scaling?: ScalingConfig

  /**
   * Hears about sessions and messages that failed
   */
  readonly logger?: Logger
}
