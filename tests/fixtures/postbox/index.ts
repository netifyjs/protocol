import {
  DatagramBootstrap,
  DatagramPacket,
  InboundHandlerAdapter,
  type DatagramChannel,
  type HandlerContext,
} from '@netifyjs/netify'

/**
 * A datagram socket whose arrivals you can await
 * @class
 */
export class Postbox extends InboundHandlerAdapter {
  /**
   * Datagrams nobody asked for yet
   */
  private readonly arrived: Uint8Array[]

  /**
   * The socket, or null
   */
  private socket: DatagramChannel | null

  /**
   * Wakes whoever waits for a datagram
   */
  private wake: () => void

  /**
   * Starts with no socket
   */
  private constructor() {
    super()

    this.arrived = []
    this.socket = null
    this.wake = (): void => undefined
  }

  /**
   * A socket on any free loopback port
   */
  public static async open(): Promise<Postbox> {
    const postbox = new Postbox()

    postbox.socket = await new DatagramBootstrap()
      .handler<Postbox>(postbox)
      .bind({
        /**
         * Loopback only
         */
        hostname: '127.0.0.1',
        /**
         * Any free port
         */
        port: 0,
      })

    return postbox
  }

  /**
   * Keeps a datagram for whoever asks
   * @param context the socket
   * @param message a datagram
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (!(message instanceof DatagramPacket)) return

    const content = message.content
    this.arrived.push(content.readBytes(content.readableBytes))
    this.wake()
  }

  /**
   * Sends a datagram to a loopback port
   * @param bytes what to send
   * @param port where to send it
   */
  public send(bytes: Uint8Array, port: number): void {
    this.socket?.writeAndFlushSync(
      new DatagramPacket(bytes, {
        /**
         * Loopback only
         */
        hostname: '127.0.0.1',
        /**
         * Where to send it
         */
        port,
      }),
    )
  }

  /**
   * The next datagram
   */
  public async next(): Promise<Uint8Array> {
    for (;;) {
      const bytes = this.arrived.shift()
      if (bytes !== undefined) return bytes

      const arrived = Promise.withResolvers<undefined>()
      this.wake = (): void => {
        arrived.resolve(undefined)
      }
      await arrived.promise
    }
  }

  /**
   * Closes the socket
   */
  public async stop(): Promise<void> {
    await this.socket?.close()
  }
}
