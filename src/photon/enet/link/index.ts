import {
  Channel,
  type ChannelOptions,
  type ChannelSetup,
  DatagramPacket,
  type PacketAddress,
} from '@netifyjs/netify'

import type { Frame } from '../../frame/index.ts'
import { EnetFrameHandler } from '../handler/index.ts'
import type { EnetSettings } from '../options/index.ts'
import { type EnetHooks, EnetPeer } from '../peer/index.ts'
import { EnetTransport } from '../transport/index.ts'

/**
 * Whoever keeps track of links
 */
export type EnetOwner = {
  /**
   * A connection is over
   * @param link the connection
   */
  released(link: EnetLink): void
}

/**
 * Ties one reliable UDP connection to the virtual channel handlers see
 * @class
 */
export class EnetLink implements EnetHooks {
  /**
   * Pipeline name of the handler that takes frames
   */
  public static readonly handler: string = 'enet'

  /**
   * The connection handlers see
   */
  public readonly channel: Channel

  /**
   * The connection on the wire
   */
  public readonly peer: EnetPeer

  /**
   * Where the other end is
   */
  public readonly remote: PacketAddress

  /**
   * Resolves at the server's answer or the connection's end
   */
  public readonly settled: Promise<void>

  /**
   * Whoever keeps track of links
   */
  private readonly owner: EnetOwner

  /**
   * Resolver behind settled
   */
  private readonly settling: PromiseWithResolvers<undefined>

  /**
   * The socket datagrams leave on
   */
  public readonly socket: Channel

  /**
   * Who datagrams are addressed to, or null
   */
  private readonly recipient: PacketAddress | null

  /**
   * Adds the application's handlers
   */
  private readonly setup: ChannelSetup

  /**
   * @param owner whoever keeps track of links
   * @param socket the socket datagrams leave on
   * @param remote where the other end is
   * @param settings timing, limits and the clock
   * @param options settings of the virtual channel
   * @param setup adds the application's handlers
   * @param client whether this end asks for the connection
   */
  private constructor(
    owner: EnetOwner,
    socket: Channel,
    remote: PacketAddress,
    settings: EnetSettings,
    options: ChannelOptions,
    setup: ChannelSetup,
    client: boolean,
  ) {
    this.owner = owner
    this.setup = setup
    this.socket = socket
    this.remote = remote
    this.recipient = client ? null : remote
    this.settling = Promise.withResolvers<undefined>()
    this.settled = this.settling.promise
    this.peer = client
      ? EnetPeer.client(settings, this)
      : EnetPeer.server(settings, this)
    this.channel = new Channel(
      new EnetTransport(remote.hostname, remote.port, this.peer),
      options,
    )
    this.channel.attributes.set<EnetPeer>(EnetPeer.key, this.peer)
  }

  /**
   * A link for a client that sent a connect
   * @param owner whoever keeps track of links
   * @param socket the socket datagrams leave on
   * @param remote where the client is
   * @param settings timing, limits and the clock
   * @param options settings of the virtual channel
   * @param setup adds the application's handlers
   */
  public static inbound(
    owner: EnetOwner,
    socket: Channel,
    remote: PacketAddress,
    settings: EnetSettings,
    options: ChannelOptions,
    setup: ChannelSetup,
  ): EnetLink {
    return new EnetLink(owner, socket, remote, settings, options, setup, false)
  }

  /**
   * A link towards a server
   * @param owner whoever keeps track of links
   * @param socket a socket connected to the server
   * @param remote where the server is
   * @param settings timing, limits and the clock
   * @param options settings of the virtual channel
   * @param setup adds the application's handlers
   */
  public static outbound(
    owner: EnetOwner,
    socket: Channel,
    remote: PacketAddress,
    settings: EnetSettings,
    options: ChannelOptions,
    setup: ChannelSetup,
  ): EnetLink {
    return new EnetLink(owner, socket, remote, settings, options, setup, true)
  }

  /**
   * Builds the virtual channel's pipeline and marks it live
   */
  public activate(): Promise<void> {
    return this.channel.activate(async (channel: Channel): Promise<void> => {
      channel.pipeline.addLast<EnetFrameHandler>(
        EnetLink.handler,
        new EnetFrameHandler(this.peer),
      )
      await this.setup(channel)
    })
  }

  /**
   * Puts a datagram on the wire
   * @param datagram bytes ready to send
   */
  public transmit(datagram: Uint8Array): void {
    this.socket.writeAndFlushSync(new DatagramPacket(datagram, this.recipient))
  }

  /**
   * Hands a message to the virtual channel
   * @param frame what arrived
   */
  public deliver(frame: Frame): void {
    void this.channel.handleMessage(frame, frame.payload.length)
  }

  /**
   * Brings the virtual channel up
   */
  public established(): void {
    this.settling.resolve(this.activate().then((): undefined => undefined))
  }

  /**
   * Closes the virtual channel and tells the owner
   */
  public closed(): void {
    void this.channel.handleClose()
    this.settling.resolve(undefined)
    this.owner.released(this)
  }
}
