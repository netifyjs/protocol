import {
  Bootstrap,
  InboundHandlerAdapter,
  type Channel,
  type ChannelSetup,
  type HandlerContext,
} from '@netifyjs/netify'

import type { PacketType } from '../../../src/index.ts'
import {
  BalancingCodec,
  type ServerRoleId,
  Travel,
} from '../../../src/photon/balancing/index.ts'
import { PacketAdapter } from '../../../src/photon/balancing/packet/adapter/index.ts'
import type { EncryptionData } from '../../../src/photon/crypto/data/index.ts'
import { EnetClient } from '../../../src/photon/enet/client/index.ts'
import type { InitFields } from '../../../src/photon/message/init/request/index.ts'
import { PhotonPeer } from '../../../src/photon/message/peer/index.ts'
import { MessagePipeline } from '../../../src/photon/message/pipeline/index.ts'
import { MessageType } from '../../../src/photon/message/type/index.ts'
import { WireMessage } from '../../../src/photon/message/wire/index.ts'
import { Subprotocol } from '../../../src/photon/websocket/subprotocol/index.ts'

/**
 * A Photon client on TCP, UDP or a WebSocket that reads typed packets
 * @class
 */
export class Lobbyist extends InboundHandlerAdapter {
  /**
   * Settles once the connection is gone
   */
  public readonly gone: Promise<void>

  /**
   * The connection, or null
   */
  public channel: Channel | null

  /**
   * Everything read that nobody has asked for yet
   */
  private readonly packets: object[]

  /**
   * Secrets a Name Server handed out, or null
   */
  private readonly data: EncryptionData | null

  /**
   * The reliable UDP connection, or null
   */
  private datagrams: EnetClient | null

  /**
   * Settles the gone promise
   */
  private readonly left: () => void

  /**
   * Wakes whoever waits for a packet
   */
  private wake: () => void

  /**
   * @param data secrets a Name Server handed out, or null
   */
  private constructor(data: EncryptionData | null = null) {
    super()

    const gone = Promise.withResolvers<undefined>()
    this.gone = gone.promise
    this.left = (): void => {
      gone.resolve(undefined)
    }
    this.channel = null
    this.packets = []
    this.data = data
    this.datagrams = null
    this.wake = (): void => undefined
  }

  /**
   * Connects over TCP and sends the init request
   * @param port where the server listens
   * @param role which kind of server it is
   * @param init what the init request carries besides the protocol
   * @param data secrets that switch payload encryption on, or null
   */
  public static async connect(
    port: number,
    role: ServerRoleId,
    init: Partial<InitFields> = {},
    data: EncryptionData | null = null,
  ): Promise<Lobbyist> {
    const client = new Lobbyist(data)

    client.channel = await new Bootstrap()
      .handler(
        MessagePipeline.tcpClient(Lobbyist.fields(init), client.wired(role)),
      )
      .connect({
        /**
         * Loopback only
         */
        hostname: '127.0.0.1',
        /**
         * Where the server listens
         */
        port,
      })

    return client
  }

  /**
   * Connects over a WebSocket and sends the init request
   * @param port where the server listens
   * @param role which kind of server it is
   * @param init what the init request carries, the subprotocol included
   * @param secure whether the client counts itself as a secure WebSocket
   * @param data secrets that switch payload encryption on, or null
   * @param tls whether the connection runs over TLS
   */
  public static async browse(
    port: number,
    role: ServerRoleId,
    init: Partial<InitFields> = {},
    secure = false,
    data: EncryptionData | null = null,
    tls = false,
  ): Promise<Lobbyist> {
    const client = new Lobbyist(data)
    const bootstrap = new Bootstrap()
    if (tls) {
      bootstrap.options({
        /**
         * Takes whatever certificate the server shows
         */
        tls: { rejectUnauthorized: false },
      })
    }

    client.channel = await bootstrap
      .handler(
        MessagePipeline.webSocketClient(
          `${tls ? 'wss' : 'ws'}://127.0.0.1:${String(port)}`,
          Lobbyist.fields(init),
          client.wired(role),
          {
            /**
             * Decides the transport the client counts itself as
             */
            secure,
          },
        ),
      )
      .connect({
        /**
         * Loopback only
         */
        hostname: '127.0.0.1',
        /**
         * Where the server listens
         */
        port,
      })

    await client.next<WireMessage>(WireMessage)
    return client
  }

  /**
   * Connects over reliable UDP and sends the init request
   * @param port where the server listens
   * @param role which kind of server it is
   * @param init what the init request carries besides the protocol
   * @param data secrets that switch datagram encryption on, or null
   */
  public static async beam(
    port: number,
    role: ServerRoleId,
    init: Partial<InitFields> = {},
    data: EncryptionData | null = null,
  ): Promise<Lobbyist> {
    const client = new Lobbyist(data)

    client.datagrams = await EnetClient.connect({
      /**
       * Acks leave on the next turn
       */
      ackDelay: 0,
      /**
       * Messages leave on the next turn
       */
      sendDelay: 0,
      /**
       * Resends come early
       */
      resendTimeout: 20,
      /**
       * Loopback only
       */
      hostname: '127.0.0.1',
      /**
       * Where the server listens
       */
      port,
      /**
       * The message layer, the codec and the client itself
       */
      setup: MessagePipeline.udpClient(
        Lobbyist.fields(init),
        client.wired(role),
      ),
    })
    client.channel = client.datagrams.channel

    await client.next<WireMessage>(WireMessage)
    return client
  }

  /**
   * An init request with what a test left out filled in
   * @param init what the test wants in it
   */
  private static fields(init: Partial<InitFields>): InitFields {
    return {
      /**
       * Protocol 1.8 on the wire
       */
      protocol: Subprotocol.GP_BINARY_V18,
      /**
       * Any id does
       */
      application: 'Test',
      ...init,
    }
  }

  /**
   * Switches encryption on once the init request is out
   * @param context the connection
   */
  public override channelActive(context: HandlerContext): void | Promise<void> {
    const peer = PhotonPeer.of(context.channel)
    if (this.data !== null) peer?.encrypt(peer.encryption(this.data))

    return context.fireChannelActive()
  }

  /**
   * Keeps whatever arrives for whoever asks
   * @param _context the connection
   * @param message a typed packet or something from the message layer
   */
  public override channelRead(
    _context: HandlerContext,
    message: unknown,
  ): void {
    if (typeof message !== 'object' || message === null) return

    this.packets.push(message)
    this.wake()
  }

  /**
   * Notes that the connection is gone
   * @param context the connection
   */
  public override channelInactive(context: HandlerContext): Promise<void> {
    this.left()

    return context.fireChannelInactive()
  }

  /**
   * How many typed packets wait to be asked for
   */
  public get unread(): number {
    return this.packets.filter(
      (packet: object): boolean => packet instanceof PacketAdapter,
    ).length
  }

  /**
   * Sends a packet
   * @param packet what to send
   * @param encrypted whether it goes out encrypted
   */
  public send(packet: PacketAdapter, encrypted = false): void {
    this.channel?.writeAndFlushSync(
      encrypted ? packet.via(Travel.reliable(0, true)) : packet,
    )
  }

  /**
   * The next packet of a type
   * @param type packet class to wait for
   */
  public async next<P>(type: PacketType<P>): Promise<P> {
    for (;;) {
      const index = this.packets.findIndex(
        (packet: object): boolean => packet.constructor === type,
      )
      if (index !== -1) return this.packets.splice(index, 1)[0] as P

      const arrived = Promise.withResolvers<undefined>()
      this.wake = (): void => {
        arrived.resolve(undefined)
      }
      await arrived.promise
    }
  }

  /**
   * Sends a request and waits for its answer
   * @param packet what to send
   * @param type packet class of the answer
   * @param encrypted whether the request goes out encrypted
   */
  public ask<P>(
    packet: PacketAdapter,
    type: PacketType<P>,
    encrypted = false,
  ): Promise<P> {
    this.send(packet, encrypted)

    return this.next<P>(type)
  }

  /**
   * Agrees on a key with the server
   */
  public async encrypt(): Promise<void> {
    const channel = this.channel
    if (channel === null) return

    channel.writeAndFlushSync(PhotonPeer.of(channel)?.negotiate())
    for (;;) {
      const message = await this.next<WireMessage>(WireMessage)
      if (message.type === MessageType.INTERNAL_RESPONSE) return
    }
  }

  /**
   * Hangs up
   */
  public async quit(): Promise<void> {
    if (this.datagrams !== null) {
      await this.datagrams.disconnect()
      return
    }

    await this.channel?.close()
  }

  /**
   * Adds the packet codec and this client to a connection
   * @param role which kind of server the client talks to
   */
  private wired(role: ServerRoleId): ChannelSetup {
    return (channel: Channel): void => {
      channel.pipeline
        .addLast<BalancingCodec>('codec', BalancingCodec.of(role))
        .addLast<Lobbyist>('lobbyist', this)
    }
  }
}
