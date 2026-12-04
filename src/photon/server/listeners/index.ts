import {
  type ChannelSetup,
  type Logger,
  ServerBootstrap,
  type ServerChannel,
} from '@netifyjs/netify'

import type { EnetOptions } from '../../enet/options/index.ts'
import { EnetServer } from '../../enet/server/index.ts'
import type { TlsSettings } from '../config/index.ts'
import type { RolePorts } from '../ports/index.ts'

/**
 * A server that can be put on any transport
 */
export type Mountable = {
  /**
   * What a TCP listener's connections need
   */
  tcp(): ChannelSetup

  /**
   * What each connection of a reliable UDP listener needs
   */
  udp(): ChannelSetup

  /**
   * What a WebSocket listener's connections need
   * @param secure whether connections arrive over TLS
   */
  webSocket(secure?: boolean): ChannelSetup
}

/**
 * Where and how one server listens
 */
export type ListenOptions = {
  /**
   * Interface to bind, or every one
   */
  readonly hostname?: string | undefined

  /**
   * Port of each transport, null for none
   */
  readonly ports: RolePorts

  /**
   * Key and certificate of the secure listener, or null
   */
  readonly tls: TlsSettings | null

  /**
   * Whether other workers bind the same TCP ports
   */
  readonly reusePort: boolean

  /**
   * Timing and limits of the UDP listener
   */
  readonly udp: EnetOptions

  /**
   * Hears about a socket buffer the system wouldn't grant
   */
  readonly logger?: Logger | undefined
}

/**
 * Every listener of one server
 * @class
 */
export class Listeners {
  /**
   * TCP and WebSocket listeners
   */
  private readonly streams: ServerChannel[]

  /**
   * Ports the listeners ended up on
   */
  private bound: RolePorts

  /**
   * The reliable UDP listener, or null
   */
  private datagrams: EnetServer | null

  /**
   * Starts with nothing bound
   */
  private constructor() {
    this.streams = []
    this.datagrams = null
    this.bound = {
      udp: null,
      tcp: null,
      webSocket: null,
      secureWebSocket: null,
    }
  }

  /**
   * Binds every transport a server asks for
   * @param server what the connections get
   * @param options where and how to listen
   */
  public static async bind(
    server: Mountable,
    options: ListenOptions,
  ): Promise<Listeners> {
    const listeners = new Listeners()

    try {
      await listeners.open(server, options)
    } catch (cause) {
      await listeners.close()
      throw new Error('Listener failed to bind', { cause })
    }

    return listeners
  }

  /**
   * Ports the listeners ended up on
   */
  public get ports(): RolePorts {
    return this.bound
  }

  /**
   * Stops taking connections and gives the open ones time to end
   * @param timeout longest wait in ms
   */
  public async shutdown(timeout: number): Promise<void> {
    await Promise.all(
      this.streams.map((stream: ServerChannel): Promise<void> =>
        stream.shutdownGracefully(timeout),
      ),
    )
    await this.close()
  }

  /**
   * Closes every listener and connection
   */
  public async close(): Promise<void> {
    const datagrams = this.datagrams
    this.datagrams = null

    await Promise.all(
      this.streams
        .splice(0)
        .map((stream: ServerChannel): Promise<void> => stream.close()),
    )
    await datagrams?.shutdown()
  }

  /**
   * Binds each transport in turn
   * @param server what the connections get
   * @param options where and how to listen
   */
  private async open(server: Mountable, options: ListenOptions): Promise<void> {
    const ports = options.ports
    const tcp =
      ports.tcp === null
        ? null
        : await this.stream(server.tcp(), ports.tcp, options, null)
    const webSocket =
      ports.webSocket === null
        ? null
        : await this.stream(
            server.webSocket(false),
            ports.webSocket,
            options,
            null,
          )
    const secureWebSocket =
      ports.secureWebSocket === null || options.tls === null
        ? null
        : await this.stream(
            server.webSocket(true),
            ports.secureWebSocket,
            options,
            options.tls,
          )

    if (ports.udp !== null) {
      this.datagrams = await EnetServer.bind({
        ...options.udp,
        ...(options.hostname === undefined
          ? {}
          : { hostname: options.hostname }),
        /**
         * Zero means any free port
         */
        port: ports.udp,
        /**
         * The server over reliable UDP
         */
        setup: server.udp(),
        ...(options.logger === undefined ? {} : { logger: options.logger }),
      })
    }

    this.bound = {
      udp: this.datagrams?.port ?? null,
      tcp: tcp?.port ?? null,
      webSocket: webSocket?.port ?? null,
      secureWebSocket: secureWebSocket?.port ?? null,
    }
  }

  /**
   * Binds one TCP port
   * @param setup what its connections need
   * @param port where to listen
   * @param options interface and port sharing
   * @param tls key and certificate, or null
   */
  private async stream(
    setup: ChannelSetup,
    port: number,
    options: ListenOptions,
    tls: TlsSettings | null,
  ): Promise<ServerChannel> {
    const stream = await new ServerBootstrap()
      .options({
        ...(tls === null ? {} : { tls }),
        /**
         * Lets every worker of a cluster take connections
         */
        reusePort: options.reusePort,
      })
      .childHandler(setup)
      .bind({
        ...(options.hostname === undefined
          ? {}
          : { hostname: options.hostname }),
        /**
         * Zero means any free port
         */
        port,
      })

    this.streams.push(stream)
    return stream
  }
}
