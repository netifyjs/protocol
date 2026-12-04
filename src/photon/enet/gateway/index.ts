import {
  type Channel,
  type ChannelOptions,
  type ChannelSetup,
  DatagramPacket,
  type HandlerContext,
  InboundHandlerAdapter,
  type PacketAddress,
} from '@netifyjs/netify'

import { DisconnectReason } from '../closure/index.ts'
import { Command, CommandType } from '../command/index.ts'
import { EnetDatagram } from '../datagram/index.ts'
import { EnetLink, type EnetOwner } from '../link/index.ts'
import { type EnetOptions, EnetSettings } from '../options/index.ts'
import { EnetPeer } from '../peer/index.ts'

/**
 * How a reliable UDP server is set up
 */
export type EnetGatewayOptions = EnetOptions & {
  /**
   * Builds the pipeline of each connection
   */
  readonly setup: ChannelSetup

  /**
   * Settings of each connection's channel
   */
  readonly channel?: ChannelOptions
}

/**
 * Serves Photon's reliable UDP on a datagram socket, one channel per client
 * @class
 */
export class EnetGateway
  extends InboundHandlerAdapter<DatagramPacket>
  implements EnetOwner
{
  /**
   * Timing, limits and the clock
   */
  private readonly settings: EnetSettings

  /**
   * Builds the pipeline of each connection
   */
  private readonly setup: ChannelSetup

  /**
   * Settings of each connection's channel
   */
  private readonly options: ChannelOptions

  /**
   * Connections by where their datagrams come from
   */
  private readonly links: Map<string, EnetLink>

  /**
   * Newcomers at an address that already has a connection
   */
  private readonly pending: Map<string, EnetLink>

  /**
   * Peer ids in use
   */
  private readonly ids: Set<number>

  /**
   * Peer id the search for a free one starts at
   */
  private next: number

  /**
   * @param options how the server is set up
   */
  private constructor(options: EnetGatewayOptions) {
    super()

    this.settings = EnetSettings.of(options)
    this.setup = options.setup
    this.options = options.channel ?? {}
    this.links = new Map<string, EnetLink>()
    this.pending = new Map<string, EnetLink>()
    this.ids = new Set<number>()
    this.next = 1
  }

  /**
   * A gateway with no connections
   * @param options how the server is set up
   */
  public static of(options: EnetGatewayOptions): EnetGateway {
    return new EnetGateway(options)
  }

  /**
   * One text for an address
   * @param address a host and port
   */
  private static key(address: PacketAddress): string {
    return `${address.hostname}|${String(address.port)}`
  }

  /**
   * How many clients are connected
   */
  public get size(): number {
    return this.links.size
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
    const sender = packet.sender
    const bytes = packet.content.toUint8Array()
    if (sender === null) return

    if (EnetDatagram.probes(bytes)) {
      context.channel.writeAndFlushSync(packet.reply(bytes.slice()))
      return
    }

    const datagram = EnetDatagram.read(bytes)
    if (datagram === null) return

    const key = EnetGateway.key(sender)
    const link = this.links.get(key)
    if (link?.peer.challenge === datagram.challenge) {
      link.peer.receive(datagram)
      return
    }

    const newcomer = this.pending.get(key)
    if (newcomer?.peer.challenge === datagram.challenge) {
      newcomer.peer.receive(datagram)
      if (newcomer.peer.proven) this.promote(key, newcomer)
      return
    }

    const connect = this.opening(datagram)
    if (connect === null) return

    newcomer?.peer.abort(DisconnectReason.LOGIC)
    if (this.links.size + this.pending.size >= this.settings.maxPeers) {
      this.refuse(context.channel, sender, datagram, connect)
      return
    }

    this.admit(context, sender, datagram, connect)
  }

  /**
   * Drops every client of a closed socket
   * @param context the datagram socket
   */
  public override channelInactive(
    context: HandlerContext,
  ): void | Promise<void> {
    this.shutdown()

    return context.fireChannelInactive()
  }

  /**
   * Forgets a connection that's over
   * @param link the connection
   */
  public released(link: EnetLink): void {
    const key = EnetGateway.key(link.remote)

    this.ids.delete(link.peer.id)
    if (this.links.get(key) === link) this.links.delete(key)
    if (this.pending.get(key) === link) this.pending.delete(key)
  }

  /**
   * Disconnects every client and stops their timers
   */
  public shutdown(): void {
    for (const link of [...this.links.values(), ...this.pending.values()]) {
      link.peer.abort(DisconnectReason.LOGIC)
    }
  }

  /**
   * The connect command that opens a datagram, or null
   * @param datagram what arrived
   */
  private opening(datagram: EnetDatagram): Command | null {
    if (datagram.flags === EnetDatagram.sealed) return null
    if (datagram.peer !== -1 && datagram.peer !== -2) return null

    const connect = datagram.commands()[0]
    if (connect?.type !== CommandType.CONNECT) return null
    if (connect.channel !== Command.control) return null
    if (connect.payload.length !== EnetPeer.greeting) return null

    return connect
  }

  /**
   * Starts a connection for a client that sent a connect
   * @param context the datagram socket
   * @param sender where the client is
   * @param datagram the datagram the connect came in
   * @param connect the connect command
   */
  private admit(
    context: HandlerContext,
    sender: PacketAddress,
    datagram: EnetDatagram,
    connect: Command,
  ): void {
    const link = EnetLink.inbound(
      this,
      context.channel,
      sender,
      this.settings,
      this.options,
      this.setup,
    )
    const id = this.allocate()
    const key = EnetGateway.key(sender)
    const contested = this.links.has(key)

    this.ids.add(id)
    if (contested) this.pending.set(key, link)
    else this.links.set(key, link)

    link.peer.accept(id, datagram, connect, contested)
    const ready = contested ? link.settled : link.activate()
    ready.catch((cause: unknown): Promise<void> => {
      link.peer.abort(DisconnectReason.LOGIC)

      return context.fireExceptionCaught(
        new Error('Channel setup failed', { cause }),
      )
    })
    link.peer.receive(datagram)
  }

  /**
   * Puts a newcomer in place of the connection its address had
   * @param key the address as text
   * @param newcomer the connection that proved itself
   */
  private promote(key: string, newcomer: EnetLink): void {
    const former = this.links.get(key)

    this.pending.delete(key)
    this.links.set(key, newcomer)
    former?.peer.abort(DisconnectReason.LOGIC)
  }

  /**
   * Tells a client the server is full
   * @param socket the datagram socket
   * @param sender where the client is
   * @param datagram the datagram the connect came in
   * @param connect the connect command
   */
  private refuse(
    socket: Channel,
    sender: PacketAddress,
    datagram: EnetDatagram,
    connect: Command,
  ): void {
    const time = this.settings.clock() | 0
    const commands = [
      Command.ack(connect, datagram.time, 0),
      Command.of(
        CommandType.DISCONNECT,
        Command.control,
        0,
        DisconnectReason.LIMIT,
        0,
      ),
    ]
    const bytes = EnetDatagram.plain(
      Buffer.from(connect.payload).readInt16BE(0),
      datagram.challenge,
      time,
      commands,
      datagram.flags === EnetDatagram.checked,
    )

    socket.writeAndFlushSync(new DatagramPacket(bytes, sender))
  }

  /**
   * A peer id nobody is using
   */
  private allocate(): number {
    let id = this.next
    while (this.ids.has(id)) {
      id = (id + 1) % EnetSettings.ids
    }

    this.next = (id + 1) % EnetSettings.ids
    return id
  }
}
