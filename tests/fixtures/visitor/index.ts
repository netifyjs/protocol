import {
  Bootstrap,
  InboundHandlerAdapter,
  type Channel,
  type HandlerContext,
} from '@netifyjs/netify'

import type { PacketType } from '../../../src/index.ts'
import {
  HandshakeRequest,
  HandshakeResponse,
  LoginRequest,
  LoginResponse,
  SmartFox2X,
  type SmartFox2XCodec,
} from '../../../src/smartfox/x2/index.ts'

/**
 * A SmartFoxServer 2X client on a plain socket
 * @class
 */
export class Visitor extends InboundHandlerAdapter {
  /**
   * Settles once the connection is gone
   */
  public readonly gone: Promise<void>

  /**
   * Messages of the errors the connection raised
   */
  public readonly errors: string[]

  /**
   * Token the handshake gave the session
   */
  public token: string

  /**
   * User id the login gave, 0 before it
   */
  public id: number

  /**
   * The connection, or null
   */
  public channel: Channel | null

  /**
   * Packets nobody asked for yet
   */
  private readonly packets: object[]

  /**
   * Settles the gone promise
   */
  private readonly left: () => void

  /**
   * Wakes whoever waits for a packet
   */
  private wake: () => void

  /**
   * Starts with no connection
   */
  private constructor() {
    super()

    const gone = Promise.withResolvers<undefined>()
    this.gone = gone.promise
    this.left = (): void => {
      gone.resolve(undefined)
    }
    this.token = ''
    this.id = 0
    this.channel = null
    this.packets = []
    this.errors = []
    this.wake = (): void => undefined
  }

  /**
   * The packet inside one frame from the server
   * @param frame header, size and body
   */
  public static open(frame: Uint8Array): object {
    const protocol = SmartFox2X.client()

    return protocol.decode(protocol.unwrap(frame[0] ?? 0, frame.subarray(3)))
  }

  /**
   * Connects and shakes hands
   * @param port where the server listens
   * @param reconnectionToken token of a lost session, or null
   */
  public static async connect(
    port: number,
    reconnectionToken: string | null = null,
  ): Promise<Visitor> {
    const visitor = new Visitor()
    const protocol = SmartFox2X.client()

    visitor.channel = await new Bootstrap()
      .handler((channel: Channel): void => {
        channel.pipeline
          .addLast<SmartFox2XCodec>('smartfox', protocol.codec())
          .addLast<Visitor>('visitor', visitor)
      })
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

    visitor.send(HandshakeRequest.of('1.7.5', 'test', reconnectionToken))
    if (reconnectionToken !== null) return visitor

    const response = await visitor.next<HandshakeResponse>(HandshakeResponse)
    visitor.token = response.token

    return visitor
  }

  /**
   * Connects, shakes hands and logs into a zone
   * @param port where the server listens
   * @param name who to log in as
   * @param zone which zone to log into
   */
  public static async named(
    port: number,
    name: string,
    zone = 'game',
  ): Promise<Visitor> {
    const visitor = await Visitor.connect(port)
    await visitor.login(name, zone)

    return visitor
  }

  /**
   * Keeps a packet for whoever asks
   * @param context the connection
   * @param message a decoded packet
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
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
   * Keeps an error the connection raised
   * @param context the connection
   * @param error what went wrong
   */
  public override exceptionCaught(
    context: HandlerContext,
    error: unknown,
  ): void {
    this.errors.push(error instanceof Error ? error.message : 'unknown')
  }

  /**
   * Logs into a zone
   * @param name who to log in as
   * @param zone which zone to log into
   */
  public async login(name: string, zone = 'game'): Promise<LoginResponse> {
    this.send(LoginRequest.of(zone, name))

    const response = await this.next<LoginResponse>(LoginResponse)
    this.id = response.id

    return response
  }

  /**
   * Sends a packet
   * @param packet what to send
   */
  public send(packet: object): void {
    this.channel?.writeAndFlushSync(packet)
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
   * Every packet up to the next one of a type, that one included
   * @param type packet class to stop at
   */
  public async until<P>(type: PacketType<P>): Promise<object[]> {
    for (;;) {
      const index = this.packets.findIndex(
        (packet: object): boolean => packet.constructor === type,
      )
      if (index !== -1) return this.packets.splice(0, index + 1)

      const arrived = Promise.withResolvers<undefined>()
      this.wake = (): void => {
        arrived.resolve(undefined)
      }
      await arrived.promise
    }
  }

  /**
   * Hangs up
   */
  public async quit(): Promise<void> {
    await this.channel?.close()
  }
}
