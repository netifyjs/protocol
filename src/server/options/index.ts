import type {
  BindOptions,
  ChannelOptions,
  ChannelSetup,
  DatagramBindOptions,
  DatagramChannel,
  ReliableSettings,
  ServerOptions,
  SocketOptions,
  WebSocketBindOptions,
  WebSocketBootstrapOptions,
  WebSocketChannel,
} from '@netifyjs/netify'

import type { PacketDispatcher } from '../../dispatch/index.ts'
import type { PacketLanes, Protocol } from '../../protocol/index.ts'
import type { Session } from '../../session/client/session/index.ts'
import type { SessionStore } from '../../session/store/index.ts'

/**
 * Where and how to listen for TCP or TLS
 */
export type TcpListenOptions = {
  /**
   * Settings for each connection
   */
  readonly channel?: SocketOptions

  /**
   * Adds handlers ahead of the codec
   */
  readonly setup?: ChannelSetup
} & BindOptions &
  ServerOptions

/**
 * Where and how to listen for WebSockets
 */
export type WebSocketListenOptions = {
  /**
   * Settings for each connection
   */
  readonly channel?: ChannelOptions

  /**
   * Adds handlers ahead of the codec
   */
  readonly setup?: ChannelSetup<WebSocketChannel>
} & WebSocketBindOptions &
  WebSocketBootstrapOptions

/**
 * Where and how to listen for reliable UDP
 */
export type UdpListenOptions = {
  /**
   * Reliability, limits and encryption
   */
  readonly reliable?: ReliableSettings

  /**
   * Lane each packet takes
   */
  readonly lanes?: PacketLanes

  /**
   * Settings for the socket
   */
  readonly channel?: ChannelOptions

  /**
   * Adds handlers ahead of the codec
   */
  readonly setup?: ChannelSetup<DatagramChannel>
} & DatagramBindOptions

/**
 * What to serve and where
 */
export type ProtocolServerOptions<U = unknown> = {
  /**
   * Protocol in the server role
   */
  readonly protocol: Protocol

  /**
   * Handles packets from every transport
   */
  readonly dispatcher: PacketDispatcher<U>

  /**
   * Holds sessions while the server restarts
   */
  readonly sessions?: SessionStore

  /**
   * Milliseconds a client gets to finish the handshake, 10000 by default and 0 for no limit
   */
  readonly handshakeTimeout?: number

  /**
   * What tools call a session, or null for the name on its user
   * @param session who it is
   */
  nameOf?(session: Session<U>): string | null

  /**
   * TCP or TLS listener
   */
  readonly tcp?: TcpListenOptions

  /**
   * WebSocket listener
   */
  readonly websocket?: WebSocketListenOptions

  /**
   * Reliable UDP listener
   */
  readonly udp?: UdpListenOptions
}
