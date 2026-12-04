import {
  type Channel,
  type ChannelOptions,
  type ChannelSetup,
  DatagramBootstrap,
  type DatagramChannel,
  type DatagramPacket,
  type HandlerContext,
  InboundHandlerAdapter,
} from '@netifyjs/netify'

import { DisconnectReason } from '../closure/index.ts'
import { EnetDatagram } from '../datagram/index.ts'
import { EnetLink, type EnetOwner } from '../link/index.ts'
import { type EnetOptions, EnetSettings } from '../options/index.ts'
import type { EnetPeer } from '../peer/index.ts'

/**
 * Where a client connects and how it behaves
 */
export type EnetClientOptions = EnetOptions & {
  /**
   * Server host name or IP
   */
  readonly hostname: string

  /**
   * Server port
   */
  readonly port: number

  /**
   * Builds the pipeline of the connection
   */
  readonly setup: ChannelSetup

  /**
   * How many channels to ask for, 2 by default
   */
  readonly channels?: number

  /**
   * Whether datagrams get a checksum, false by default
   */
  readonly crc?: boolean

  /**
   * Settings of the connection's channel
   */
  readonly channel?: ChannelOptions
}

/**
 * A client of Photon's reliable UDP, for bots and tests
 * @class
 */
export class EnetClient
  extends InboundHandlerAdapter<DatagramPacket>
  implements EnetOwner
{
  /**
   * Where to connect and how to behave
   */
  private readonly options: EnetClientOptions

  /**
   * Timing, limits and the clock
   */
  private readonly settings: EnetSettings

  /**
   * The connection, or null
   */
  private link: EnetLink | null

  /**
   * @param options where to connect and how to behave
   */
  private constructor(options: EnetClientOptions) {
    super()

    this.options = options
    this.settings = EnetSettings.of(options)
    this.link = null
  }

  /**
   * Connects to a server and waits for it to accept
   * @param options where to connect and how to behave
   */
  public static async connect(options: EnetClientOptions): Promise<EnetClient> {
    const client = new EnetClient(options)
    const socket = await new DatagramBootstrap()
      .handler((channel: DatagramChannel): void => {
        channel.pipeline.addLast<EnetClient>(EnetLink.handler, client)
      })
      .connect({
        /**
         * Server host name or IP
         */
        remoteHostname: options.hostname,
        /**
         * Server port
         */
        remotePort: options.port,
      })
    const link = client.open(socket)

    link.peer.connect(options.channels ?? 2, options.crc ?? false)

    try {
      await link.settled
    } catch (cause) {
      link.peer.abort(DisconnectReason.CLIENT)
      throw new Error('Channel setup failed', { cause })
    }

    if (!link.peer.open) throw new Error('Connection failed')
    return client
  }

  /**
   * The connection handlers see
   */
  public get channel(): Channel {
    return this.require().channel
  }

  /**
   * The connection on the wire
   */
  public get peer(): EnetPeer {
    return this.require().peer
  }

  /**
   * Takes one datagram from the socket
   * @param context the datagram socket
   * @param packet what arrived
   */
  public override channelRead(
    context: HandlerContext,
    packet: DatagramPacket,
  ): void {
    const datagram = EnetDatagram.read(packet.content.toUint8Array())
    if (datagram === null) return

    this.link?.peer.receive(datagram)
  }

  /**
   * Closes the socket of a connection that's over
   * @param link the connection
   */
  public released(link: EnetLink): void {
    void link.socket.close()
  }

  /**
   * Hangs up and waits for the socket to close
   * @param reason reserved byte the server is shown, the client's own by default
   */
  public async disconnect(reason?: number): Promise<void> {
    const link = this.require()

    link.peer.disconnect(reason)
    await link.socket.closed
  }

  /**
   * Closes the socket without telling the server
   */
  public async vanish(): Promise<void> {
    await this.require().socket.close()
  }

  /**
   * Makes the connection for a socket that just opened
   * @param socket a socket connected to the server
   */
  private open(socket: Channel): EnetLink {
    const options = this.options
    const link = EnetLink.outbound(
      this,
      socket,
      { hostname: options.hostname, port: options.port },
      this.settings,
      options.channel ?? {},
      options.setup,
    )

    this.link = link
    return link
  }

  /**
   * The open connection
   */
  private require(): EnetLink {
    if (this.link === null) throw new Error('Client is not connected')

    return this.link
  }
}
