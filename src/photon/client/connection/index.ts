import {
  Bootstrap,
  type Channel,
  type ChannelSetup,
  type HandlerContext,
  InboundHandlerAdapter,
} from '@netifyjs/netify'

import type { PacketType } from '../../../dispatch/route/index.ts'
import { BalancingCodec } from '../../balancing/codec/index.ts'
import type { PacketAdapter } from '../../balancing/packet/adapter/index.ts'
import type { ServerRoleId } from '../../balancing/role/index.ts'
import { Travel } from '../../balancing/travel/index.ts'
import type { EncryptionData } from '../../crypto/data/index.ts'
import { EnetClient } from '../../enet/client/index.ts'
import type { InitFields } from '../../message/init/request/index.ts'
import { PhotonPeer } from '../../message/peer/index.ts'
import { MessagePipeline } from '../../message/pipeline/index.ts'
import { MessageType } from '../../message/type/index.ts'
import { WireMessage } from '../../message/wire/index.ts'
import type { ServerEndpoint } from '../endpoint/index.ts'
import type { ClientOptions } from '../options/index.ts'

/**
 * Someone waiting for the next arrival
 */
type Waiter = {
  /**
   * Looks at what's arrived
   */
  readonly wake: () => void

  /**
   * Gives up
   * @param reason why nothing more arrives
   */
  readonly fail: (reason: Error) => void
}

/**
 * One connection from a client to a Name, Master or Game Server
 * @class
 */
export class ClientConnection extends InboundHandlerAdapter {
  /**
   * Resolves once the connection has closed
   */
  public readonly closed: Promise<void>

  /**
   * Where the server listens
   */
  public readonly endpoint: ServerEndpoint

  /**
   * Everything that arrived and nobody took yet
   */
  private readonly arrived: object[]

  /**
   * Everyone waiting for an arrival
   */
  private readonly waiters: Set<Waiter>

  /**
   * Secrets that switch encryption on as the connection opens, or null
   */
  private readonly data: EncryptionData | null

  /**
   * Settles the closed promise
   */
  private readonly left: () => void

  /**
   * The connection once it's open, or null
   */
  private socket: Channel | null

  /**
   * The UDP side of the connection, or null
   */
  private datagrams: EnetClient | null

  /**
   * Whether the connection has closed
   */
  private ended: boolean

  /**
   * @param endpoint where the server listens
   * @param data secrets that switch encryption on, or null
   */
  private constructor(endpoint: ServerEndpoint, data: EncryptionData | null) {
    super()

    const closed = Promise.withResolvers<undefined>()

    this.closed = closed.promise
    this.endpoint = endpoint
    this.arrived = []
    this.waiters = new Set<Waiter>()
    this.data = data
    this.socket = null
    this.datagrams = null
    this.ended = false
    this.left = (): void => {
      closed.resolve(undefined)
    }
  }

  /**
   * Connects to a server and waits for its answer to the init request
   * @param endpoint where the server listens
   * @param role which server it is
   * @param options how the client connects
   * @param init what the init request carries
   * @param data secrets that switch encryption on, or null
   */
  public static async open(
    endpoint: ServerEndpoint,
    role: ServerRoleId,
    options: ClientOptions,
    init: InitFields,
    data: EncryptionData | null = null,
  ): Promise<ClientConnection> {
    const connection = new ClientConnection(endpoint, data)
    const setup = connection.wired(role)

    try {
      if (options.transport === 'udp') {
        await connection.beam(options, init, setup)
      } else if (options.transport === 'tcp') {
        await connection.dial(MessagePipeline.tcpClient(init, setup), false)
      } else {
        await connection.browse(options, init, setup)
      }
    } catch (cause) {
      throw new Error('Connection failed', { cause })
    }

    await connection.next<WireMessage>(WireMessage)

    return connection
  }

  /**
   * The open connection
   */
  public get channel(): Channel {
    if (this.socket === null) throw new Error('Connection is not open')

    return this.socket
  }

  /**
   * Whether the connection is still open
   */
  public get open(): boolean {
    return !this.ended
  }

  /**
   * Whether operations can go out encrypted
   */
  public get confidential(): boolean {
    return PhotonPeer.of(this.channel)?.confidential ?? false
  }

  /**
   * Whether the transport itself is encrypted
   */
  public get secure(): boolean {
    return PhotonPeer.of(this.channel)?.secure ?? false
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
   * Keeps whatever arrives for whoever asks next
   * @param _context the connection
   * @param message a packet or a message of the layer below
   */
  public override channelRead(
    _context: HandlerContext,
    message: unknown,
  ): void {
    if (typeof message !== 'object' || message === null) return

    this.arrived.push(message)
    for (const waiter of [...this.waiters]) {
      waiter.wake()
    }
  }

  /**
   * Tells everyone waiting that nothing more arrives
   * @param context the connection
   */
  public override channelInactive(context: HandlerContext): Promise<void> {
    this.ended = true
    this.left()
    for (const waiter of [...this.waiters]) {
      waiter.fail(new Error('Connection closed'))
    }

    return context.fireChannelInactive()
  }

  /**
   * Sends a packet
   * @param packet what to send
   * @param encrypted whether it goes out encrypted
   */
  public send(packet: PacketAdapter, encrypted = false): void {
    if (this.ended) throw new Error('Connection closed')

    this.channel.writeAndFlushSync(
      encrypted ? packet.via(Travel.reliable(0, true)) : packet,
    )
  }

  /**
   * The next arrival of one kind
   * @param type class of the packet or message
   */
  public next<P>(type: PacketType<P>): Promise<P> {
    const found = this.taken<P>(type)
    if (found !== null) return Promise.resolve<P>(found)
    if (this.ended) return Promise.reject(new Error('Connection closed'))

    const arrival = Promise.withResolvers<P>()
    const waiter: Waiter = {
      wake: (): void => {
        const next = this.taken<P>(type)
        if (next === null) return

        this.waiters.delete(waiter)
        arrival.resolve(next)
      },
      fail: (reason: Error): void => {
        this.waiters.delete(waiter)
        arrival.reject(reason)
      },
    }
    this.waiters.add(waiter)

    return arrival.promise
  }

  /**
   * Sends a request and waits for its answer
   * @param packet what to send
   * @param type class of the answer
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
    const peer = PhotonPeer.of(this.channel)
    if (peer === null) throw new Error('Connection has no message layer')

    this.channel.writeAndFlushSync(peer.negotiate())
    for (;;) {
      const message = await this.next<WireMessage>(WireMessage)
      if (message.type === MessageType.INTERNAL_RESPONSE) return
    }
  }

  /**
   * Says goodbye and closes the connection
   * @param reason reserved byte of a UDP goodbye, the client's own by default
   */
  public async quit(reason?: number): Promise<void> {
    if (this.datagrams !== null) await this.datagrams.disconnect(reason)
    else await this.socket?.close()

    await this.closed
  }

  /**
   * Cuts the connection without a goodbye
   */
  public async cut(): Promise<void> {
    await this.datagrams?.vanish()
    await this.socket?.close()
    await this.closed
  }

  /**
   * The oldest arrival of one kind, or null
   * @param type class of the packet or message
   */
  private taken<P>(type: PacketType<P>): P | null {
    const index = this.arrived.findIndex(
      (arrival: object): boolean => arrival.constructor === type,
    )
    if (index === -1) return null

    return this.arrived.splice(index, 1)[0] as P
  }

  /**
   * Connects over reliable UDP
   * @param options how the client connects
   * @param init what the init request carries
   * @param setup builds the pipeline above the message layer
   */
  private async beam(
    options: ClientOptions,
    init: InitFields,
    setup: ChannelSetup,
  ): Promise<void> {
    this.datagrams = await EnetClient.connect({
      ...(options.udp ?? {}),
      /**
       * Server host name or IP
       */
      hostname: this.endpoint.hostname,
      /**
       * Server port
       */
      port: this.endpoint.port,
      /**
       * Builds the pipeline above the transport
       */
      setup: MessagePipeline.udpClient(init, setup),
    })
    this.socket = this.datagrams.channel
  }

  /**
   * Connects over WebSocket
   * @param options how the client connects
   * @param init what the init request carries
   * @param setup builds the pipeline above the message layer
   */
  private async browse(
    options: ClientOptions,
    init: InitFields,
    setup: ChannelSetup,
  ): Promise<void> {
    const secure = options.transport === 'secureWebSocket'

    await this.dial(
      MessagePipeline.webSocketClient(
        this.endpoint.socket(secure),
        init,
        setup,
        {
          /**
           * Whether TLS wraps the socket
           */
          secure,
        },
      ),
      secure && options.insecure === true,
    )
  }

  /**
   * Connects a stream socket
   * @param setup builds the whole pipeline
   * @param trusting whether unsigned certificates pass
   */
  private async dial(setup: ChannelSetup, trusting: boolean): Promise<void> {
    const bootstrap = new Bootstrap()
    if (trusting) {
      bootstrap.options({
        /**
         * Accepts certificates nobody signed
         */
        tls: { rejectUnauthorized: false },
      })
    }

    this.socket = await bootstrap.handler(setup).connect({
      /**
       * Server host name or IP
       */
      hostname: this.endpoint.hostname,
      /**
       * Server port
       */
      port: this.endpoint.port,
    })
  }

  /**
   * Puts the packet codec and this connection above the message layer
   * @param role which server the connection goes to
   */
  private wired(role: ServerRoleId): ChannelSetup {
    return (channel: Channel): void => {
      channel.pipeline
        .addLast<BalancingCodec>('photon:balancing', BalancingCodec.of(role))
        .addLast<ClientConnection>('photon:client', this)
    }
  }
}
