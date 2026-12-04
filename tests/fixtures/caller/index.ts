import {
  Bootstrap,
  ByteBuf,
  InboundHandlerAdapter,
  type Channel,
  type HandlerContext,
} from '@netifyjs/netify'

import { type LineCodec, LineProtocol } from '../lines/index.ts'

/**
 * A line protocol client that keeps what the server says
 * @class
 */
export class Caller extends InboundHandlerAdapter {
  /**
   * Settles once the server hangs up
   */
  public readonly gone: Promise<void>

  /**
   * Lines nobody asked for yet
   */
  private readonly lines: string[]

  /**
   * Settles the gone promise
   */
  private readonly left: () => void

  /**
   * The connection, or null
   */
  private channel: Channel | null

  /**
   * Tells a waiting reader something arrived
   */
  private wake: () => void

  /**
   * Starts with nothing heard
   */
  private constructor() {
    super()

    const gone = Promise.withResolvers<undefined>()
    this.gone = gone.promise
    this.left = (): void => {
      gone.resolve(undefined)
    }
    this.lines = []
    this.channel = null
    this.wake = (): void => undefined
  }

  /**
   * Connects to a line server
   * @param port where the server listens
   */
  public static async connect(port: number): Promise<Caller> {
    const caller = new Caller()
    const protocol = new LineProtocol()

    caller.channel = await new Bootstrap()
      .handler((channel: Channel): void => {
        channel.pipeline
          .addLast<LineCodec>('lines', protocol.codec())
          .addLast<Caller>('caller', caller)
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

    return caller
  }

  /**
   * Connects and enters a hall
   * @param port where the server listens
   * @param hall which hall to enter
   * @param name who to be there
   */
  public static async entered(
    port: number,
    hall: string,
    name: string,
  ): Promise<Caller> {
    const caller = await Caller.connect(port)
    await caller.ask(`enter ${hall} ${name}`, 'entered')

    return caller
  }

  /**
   * Keeps a line for whoever asks
   * @param context the connection
   * @param message a decoded line
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (typeof message !== 'string') return

    this.lines.push(message)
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
   * Sends text exactly as given, in one write
   * @param text one line or several, newlines included
   */
  public raw(text: string): void {
    this.channel?.writeAndFlushSync(
      ByteBuf.wrap(new TextEncoder().encode(text)),
    )
  }

  /**
   * Sends a line and gives the words after the reply's first
   * @param line what to send
   * @param reply first word of the answer
   */
  public ask(line: string, reply: string): Promise<string[]> {
    this.channel?.writeAndFlushSync(line)

    return this.next(reply)
  }

  /**
   * The words after the first of the next line that starts with a word
   * @param word first word to wait for
   */
  public async next(word: string): Promise<string[]> {
    for (;;) {
      const index = this.lines.findIndex(
        (line: string): boolean => line.split(' ')[0] === word,
      )
      const line = this.lines[index]
      if (line !== undefined) {
        this.lines.splice(index, 1)
        return line.split(' ').slice(1)
      }

      const arrived = Promise.withResolvers<undefined>()
      this.wake = (): void => {
        arrived.resolve(undefined)
      }
      await arrived.promise
    }
  }

  /**
   * Every line up to the next one that starts with a word, that one left out
   * @param word first word of the line to stop at
   */
  public async until(word: string): Promise<string[]> {
    for (;;) {
      const index = this.lines.findIndex(
        (line: string): boolean => line.split(' ')[0] === word,
      )
      if (index !== -1) return this.lines.splice(0, index + 1).slice(0, index)

      const arrived = Promise.withResolvers<undefined>()
      this.wake = (): void => {
        arrived.resolve(undefined)
      }
      await arrived.promise
    }
  }

  /**
   * Every line nobody asked for yet
   */
  public rest(): string[] {
    return this.lines.splice(0)
  }

  /**
   * Hangs up
   */
  public async quit(): Promise<void> {
    await this.channel?.close()
  }
}
