import {
  ByteBuf,
  DatagramPacket,
  InboundHandlerAdapter,
  type Channel,
  type HandlerContext,
  type PacketAddress,
  type ShardLink,
} from '@netifyjs/netify'

import { Courier } from '../../../scale/courier/index.ts'
import {
  DatagramSwitch,
  type DatagramVerdict,
} from '../../../scale/datagram/index.ts'
import { SmartFox2XCodec } from '../codec/index.ts'
import { SfsObject } from '../data/object/index.ts'
import { Controller } from '../format/contract/index.ts'
import { HeaderFlag } from '../header/index.ts'
import { ExtensionRequest } from '../packet/extension/request/index.ts'
import type { SmartFox2X } from '../protocol/index.ts'
import type { SessionLookup } from '../sessions/index.ts'

/**
 * How the datagram side is set up
 */
export type UdpOptions = {
  /**
   * Connects the server's shards
   */
  readonly link?: ShardLink | null

  /**
   * Goes in front of the link topics the gateway uses
   */
  readonly topic?: string
}

/**
 * A user's datagram address and their counter
 */
type UdpPeer = {
  /**
   * The connection they logged in on
   */
  readonly channel: Channel

  /**
   * Where their datagrams come from
   */
  readonly address: PacketAddress

  /**
   * Shard whose socket their datagrams use, null for this one
   */
  readonly via: number | null

  /**
   * Id the next datagram to them gets
   */
  next: bigint
}

/**
 * Takes extension messages sent as datagrams and sends them back the same way
 * @class
 */
export class UdpGateway extends InboundHandlerAdapter {
  /**
   * Goes in front of the link topics the gateway uses by default
   */
  public static readonly topic: string = 'netify:protocol:smartfox2x:udp'

  /**
   * Largest payload the 2 byte size field can describe
   */
  private static readonly largest: number = 32_767

  /**
   * What the gateway speaks
   */
  private readonly protocol: SmartFox2X

  /**
   * Finds the connection a user logged in on
   */
  private readonly sessions: SessionLookup

  /**
   * Users who shook hands, by where their datagrams come from
   */
  private readonly byAddress: Map<string, UdpPeer>

  /**
   * Users who shook hands, by the connection they logged in on
   */
  private readonly byChannel: Map<Channel, UdpPeer>

  /**
   * Passes datagrams between shards, or null
   */
  private readonly shards: DatagramSwitch | null

  /**
   * The socket datagrams leave on, or null
   */
  private socket: Channel | null

  /**
   * @param protocol what the gateway speaks
   * @param sessions finds the connection a user logged in on
   * @param options how the datagram side is set up
   */
  public constructor(
    protocol: SmartFox2X,
    sessions: SessionLookup,
    options: UdpOptions = {},
  ) {
    super()

    const link = options.link ?? null

    this.protocol = protocol
    this.sessions = sessions
    this.byAddress = new Map<string, UdpPeer>()
    this.byChannel = new Map<Channel, UdpPeer>()
    this.socket = null
    this.shards =
      link === null || link.count < 2
        ? null
        : DatagramSwitch.of(
            Courier.of(link, options.topic ?? UdpGateway.topic),
            (
              bytes: Uint8Array,
              sender: PacketAddress,
              via: number,
            ): Promise<DatagramVerdict> =>
              this.receive(ByteBuf.wrap(bytes), sender, via),
          )
  }

  /**
   * One text for an address
   * @param address a host and port
   */
  private static key(address: PacketAddress): string {
    return `${address.hostname}|${String(address.port)}`
  }

  /**
   * An address without the IPv4 in IPv6 prefix
   * @param hostname an IP as text
   */
  private static plain(hostname: string): string {
    return hostname.startsWith('::ffff:') ? hostname.slice(7) : hostname
  }

  /**
   * Whether a user has shaken hands over UDP
   * @param channel the connection they logged in on
   */
  public ready(channel: Channel): boolean {
    return this.byChannel.has(channel)
  }

  /**
   * Sends a packet as a datagram, or over the user's connection if it can't
   * @param channel the connection they logged in on
   * @param packet what to send
   */
  public send(channel: Channel, packet: object): boolean {
    const peer = this.byChannel.get(channel)
    const able =
      peer !== undefined && (peer.via !== null || this.socket !== null)
    const payload = able ? this.protocol.payload(packet, peer.next) : null
    const frame =
      payload === null
        ? null
        : this.protocol.frame(payload, SmartFox2XCodec.cipherOf(channel), true)

    if (
      peer === undefined ||
      frame === null ||
      frame.length - 3 > UdpGateway.largest
    ) {
      channel.writeAndFlushSync(packet)
      return false
    }

    peer.next += 1n
    this.emit(frame, peer.address, peer.via)

    return true
  }

  /**
   * Remembers the socket datagrams leave on
   * @param context the datagram socket
   */
  public override channelActive(context: HandlerContext): Promise<void> {
    const socket = context.channel

    this.socket = socket
    this.shards?.bind((bytes: Uint8Array, recipient: PacketAddress): void => {
      socket.writeAndFlushSync(new DatagramPacket(bytes, recipient))
    })

    return context.fireChannelActive()
  }

  /**
   * Handles one datagram, or passes it to the shard its sender is on
   * @param context the datagram socket
   * @param message a datagram, or anything else
   */
  public override async channelRead(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    if (!(message instanceof DatagramPacket) || message.sender === null) {
      await context.fireChannelRead(message)
      return
    }

    const content = message.content
    const start = content.readerIndex
    const verdict = await this.receive(content, message.sender, null)
    if (verdict === 'taken' || this.shards === null) return

    content.readerIndex = start
    this.shards.forward(
      content.readBytes(content.readableBytes),
      message.sender,
    )
  }

  /**
   * Runs one datagram and says whether its sender belongs to this shard
   * @param content the datagram
   * @param sender where it came from
   * @param via shard whose socket it arrived on, null for this one
   */
  private async receive(
    content: ByteBuf,
    sender: PacketAddress,
    via: number | null,
  ): Promise<DatagramVerdict> {
    if (content.readableBytes < 4) return 'taken'

    const header = content.readUint8()
    const size = content.readUint16()
    if (size !== content.readableBytes) return 'taken'
    if (size > this.protocol.maxMessageSize + 16) return 'taken'

    const peer = this.byAddress.get(UdpGateway.key(sender))
    const encrypted = (header & HeaderFlag.ENCRYPTED) !== 0
    if (peer === undefined) {
      if (encrypted || (via === null && this.shards?.knows(sender) === true)) {
        return 'missed'
      }
    }

    const envelope = this.protocol.unwrap(
      header,
      content.readBytes(size),
      peer === undefined ? null : SmartFox2XCodec.cipherOf(peer.channel),
    )

    if (envelope.has('h')) {
      return this.greet(envelope, sender, via) ? 'taken' : 'missed'
    }

    if (peer === undefined) return 'missed'

    await this.deliver(peer, envelope)
    return 'taken'
  }

  /**
   * Sends one datagram from this shard's socket or another's
   * @param frame the datagram
   * @param recipient where it goes
   * @param via shard whose socket it leaves on, null for this one
   */
  private emit(
    frame: Uint8Array,
    recipient: PacketAddress,
    via: number | null,
  ): void {
    if (via !== null) {
      this.shards?.emit(via, frame, recipient)
      return
    }

    this.socket?.writeAndFlushSync(new DatagramPacket(frame, recipient))
  }

  /**
   * Ties a datagram address to a logged in user and says so, false if they aren't here
   * @param envelope the init message
   * @param sender where it came from
   * @param via shard whose socket it arrived on, null for this one
   */
  private greet(
    envelope: SfsObject,
    sender: PacketAddress,
    via: number | null,
  ): boolean {
    const user = envelope.getNumber('u')
    const channel = user === null ? null : this.sessions.byUser(user)
    if (channel === null) return false
    if (
      UdpGateway.plain(channel.remoteAddress) !==
      UdpGateway.plain(sender.hostname)
    ) {
      return true
    }

    this.bind(channel, sender, via)

    const reply = SfsObject.of()
      .putByte('c', Controller.EXTENSION)
      .putByte('h', 1)
    this.emit(
      this.protocol.frame(this.protocol.serializer.encode(reply), null, true),
      sender,
      via,
    )

    return true
  }

  /**
   * Remembers where a user's datagrams come from
   * @param channel the connection they logged in on
   * @param address where their datagrams come from
   * @param via shard whose socket they use, null for this one
   */
  private bind(
    channel: Channel,
    address: PacketAddress,
    via: number | null,
  ): void {
    const known = this.byChannel.get(channel)
    if (known !== undefined) this.unbind(known)

    const peer: UdpPeer = { channel, address, via, next: known?.next ?? 0n }
    this.byChannel.set(channel, peer)
    this.byAddress.set(UdpGateway.key(address), peer)

    if (known !== undefined) return
    void channel.closed.then((): void => {
      const last = this.byChannel.get(channel)
      if (last === undefined) return

      this.byChannel.delete(channel)
      this.unbind(last)
    })
  }

  /**
   * Forgets where a user's datagrams came from
   * @param peer the user and their old address
   */
  private unbind(peer: UdpPeer): void {
    const key = UdpGateway.key(peer.address)
    if (this.byAddress.get(key) === peer) this.byAddress.delete(key)
    if (peer.via !== null) this.shards?.release(peer.via, peer.address)
  }

  /**
   * Passes an extension message to the sender's own connection
   * @param peer who sent it
   * @param envelope the message
   */
  private async deliver(peer: UdpPeer, envelope: SfsObject): Promise<void> {
    const user = envelope.getNumber('u')
    if (user === null || this.sessions.byUser(user) !== peer.channel) return

    const request = this.protocol.decode(envelope)
    if (!(request instanceof ExtensionRequest)) return

    await peer.channel.handleMessage(
      ExtensionRequest.of(
        request.command,
        request.params,
        request.room,
        envelope.getLong('i') ?? 0n,
      ),
    )
  }
}
