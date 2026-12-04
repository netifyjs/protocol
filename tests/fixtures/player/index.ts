import {
  Bootstrap,
  InboundHandlerAdapter,
  type Channel,
  type HandlerContext,
} from '@netifyjs/netify'

import type { PacketType } from '../../../src/index.ts'
import {
  LoginAccepted,
  LoginRequest,
  SmartFoxPro,
  type SmartFoxProCodec,
} from '../../../src/smartfox/pro/index.ts'

/**
 * A SmartFoxServer client that keeps what it's sent
 * @class
 */
export class Player extends InboundHandlerAdapter {
  /**
   * Resolves once the server hangs up
   */
  public readonly gone: Promise<void>

  /**
   * Messages of the errors the connection raised
   */
  public readonly errors: string[]

  /**
   * What arrived and hasn't been asked for yet
   */
  private readonly packets: object[]

  /**
   * Settles the gone promise
   */
  private readonly left: () => void

  /**
   * The connection, or null before it's up
   */
  private channel: Channel | null

  /**
   * Wakes whoever is waiting for a packet
   */
  private wake: () => void

  /**
   * Starts unconnected
   */
  private constructor() {
    super()

    const gone = Promise.withResolvers<undefined>()
    this.gone = gone.promise
    this.left = (): void => {
      gone.resolve(undefined)
    }
    this.errors = []
    this.packets = []
    this.channel = null
    this.wake = (): void => undefined
  }

  /**
   * A client connected to a local server
   * @param port where the server listens
   */
  public static async connect(port: number): Promise<Player> {
    const player = new Player()
    const protocol = SmartFoxPro.client()

    player.channel = await new Bootstrap()
      .handler((channel: Channel): void => {
        channel.pipeline
          .addLast<SmartFoxProCodec>('smartfox', protocol.codec())
          .addLast<Player>('player', player)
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

    return player
  }

  /**
   * A client that's already logged in
   * @param port where the server listens
   * @param name who to log in as
   * @param zone which zone to log into
   */
  public static async named(
    port: number,
    name: string,
    zone = 'game',
  ): Promise<Player> {
    const player = await Player.connect(port)
    player.send(LoginRequest.of(zone, name))
    await player.next<LoginAccepted>(LoginAccepted)

    return player
  }

  /**
   * Keeps one packet
   * @param context the connection
   * @param message what arrived
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (typeof message !== 'object' || message === null) return

    this.packets.push(message)
    this.wake()
  }

  /**
   * Notes that the server hung up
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
   * Sends one packet
   * @param packet what to send
   */
  public send(packet: object): void {
    this.channel?.writeAndFlushSync(packet)
  }

  /**
   * The oldest unread packet of a class, skipping the others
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
