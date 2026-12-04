import {
  DatagramBootstrap,
  type DatagramChannel,
  type Logger,
} from '@netifyjs/netify'

import { EnetGateway, type EnetGatewayOptions } from '../gateway/index.ts'
import { EnetSettings } from '../options/index.ts'

/**
 * Where a reliable UDP server listens and how it's set up
 */
export type EnetServerOptions = EnetGatewayOptions & {
  /**
   * Interface to bind, or all of them
   */
  readonly hostname?: string

  /**
   * Port to bind, or 0 for any free one
   */
  readonly port?: number

  /**
   * Hears about a socket buffer the system wouldn't grant
   */
  readonly logger?: Logger
}

/**
 * A bound socket that serves Photon's reliable UDP
 * @class
 */
export class EnetServer {
  /**
   * Keeps track of the clients
   */
  public readonly gateway: EnetGateway

  /**
   * The bound socket
   */
  private readonly socket: DatagramChannel

  /**
   * @param gateway keeps track of the clients
   * @param socket the bound socket
   */
  private constructor(gateway: EnetGateway, socket: DatagramChannel) {
    this.gateway = gateway
    this.socket = socket
  }

  /**
   * Binds a socket and starts taking clients
   * @param options where to listen and how the server is set up
   */
  public static async bind(options: EnetServerOptions): Promise<EnetServer> {
    const gateway = EnetGateway.of(options)
    const settings = EnetSettings.of(options)
    const socket = await new DatagramBootstrap()
      .options(options.logger === undefined ? {} : { logger: options.logger })
      .handler((channel: DatagramChannel): void => {
        channel.pipeline.addLast<EnetGateway>('enet', gateway)
      })
      .bind({
        /**
         * Falls back to every interface
         */
        hostname: options.hostname ?? DatagramBootstrap.defaultHostname,
        /**
         * Zero means any free port
         */
        port: options.port ?? 0,
        /**
         * Room for a burst from every client
         */
        receiveBufferSize: settings.receiveBufferSize,
        ...(settings.sendBufferSize === null
          ? {}
          : {
              /**
               * Room for a burst to every client
               */
              sendBufferSize: settings.sendBufferSize,
            }),
      })

    return new EnetServer(gateway, socket)
  }

  /**
   * Port the socket is bound to
   */
  public get port(): number {
    return this.socket.localAddress.port
  }

  /**
   * Disconnects every client and closes the socket
   */
  public async shutdown(): Promise<void> {
    this.gateway.shutdown()
    await this.socket.close()
    await this.socket.closed
  }
}
