import { afterAll, describe, expect, test } from 'bun:test'

import {
  Bootstrap,
  InboundHandlerAdapter,
  ServerBootstrap,
  type Channel,
  type HandlerContext,
  type ServerChannel,
} from '@netifyjs/netify'
import type { Socket } from 'bun'

import { Delivery, Frame } from '../../../src/photon/frame/index.ts'
import {
  ServerClock,
  TcpClientCodec,
  TcpPing,
  TcpPong,
  TcpServerCodec,
} from '../../../src/photon/tcp/index.ts'

/**
 * A clock stuck at one moment
 * @class
 */
class StoppedClock extends ServerClock {
  /**
   * Always the same time
   */
  public override now(): number {
    return 0x01020304
  }
}

/**
 * Sends every frame straight back
 * @class
 */
class Echo extends InboundHandlerAdapter {
  /**
   * Writes a frame back as it came
   * @param context the connection
   * @param message a frame
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    return context.writeAndFlush(message)
  }

  /**
   * Notes why a connection was dropped
   * @param _context the connection
   * @param error what the codec reported
   */
  public override exceptionCaught(
    _context: HandlerContext,
    error: unknown,
  ): void {
    refusals.push(error instanceof Error ? error.message : String(error))
  }
}

/**
 * Keeps whatever a client codec reads
 * @class
 */
class Inbox extends InboundHandlerAdapter {
  /**
   * Messages nobody has asked for yet
   */
  private readonly held: unknown[]

  /**
   * Callers waiting for a message
   */
  private readonly waiting: ((message: unknown) => void)[]

  /**
   * Starts empty
   */
  public constructor() {
    super()

    this.held = []
    this.waiting = []
  }

  /**
   * Hands a message to whoever waits, or keeps it
   * @param _context the connection
   * @param message a frame or a ping answer
   */
  public override channelRead(
    _context: HandlerContext,
    message: unknown,
  ): void {
    const waiter = this.waiting.shift()
    if (waiter === undefined) this.held.push(message)
    else waiter(message)
  }

  /**
   * The next message read
   */
  public next(): Promise<unknown> {
    if (this.held.length > 0) return Promise.resolve(this.held.shift())

    return new Promise<unknown>((resolve: (message: unknown) => void): void => {
      this.waiting.push(resolve)
    })
  }
}

/**
 * A bare socket that speaks in bytes
 * @class
 */
class Wire {
  /**
   * Bytes read and not yet taken
   */
  private received: Uint8Array

  /**
   * Wakes whoever waits for bytes
   */
  private wake: () => void

  /**
   * The open socket, or null
   */
  private socket: Socket | null

  /**
   * Settles once the server hangs up
   */
  public readonly closed: Promise<void>

  /**
   * Ends the wait for a hang up
   */
  private readonly hungUp: () => void

  /**
   * Starts with nothing read
   */
  private constructor() {
    const { promise, resolve } = Promise.withResolvers<undefined>()

    this.received = new Uint8Array(0)
    this.wake = (): void => undefined
    this.socket = null
    this.closed = promise
    this.hungUp = (): void => {
      resolve(undefined)
    }
  }

  /**
   * Connects to a server on loopback
   * @param port where it listens
   */
  public static async open(port: number): Promise<Wire> {
    const wire = new Wire()
    wire.socket = await Bun.connect({
      /**
       * Loopback only
       */
      hostname: '127.0.0.1',
      /**
       * The server under test
       */
      port,
      /**
       * Collects bytes and notes the close
       */
      socket: {
        /**
         * Adds a chunk to what's been read
         * @param _socket the connection
         * @param chunk bytes from the server
         */
        data(_socket: Socket, chunk: Uint8Array): void {
          wire.received = Uint8Array.from([...wire.received, ...chunk])
          wire.wake()
        },
        /**
         * Notes the hang up
         */
        close(): void {
          wire.hungUp()
        },
      },
    })

    return wire
  }

  /**
   * Writes bytes in one go
   * @param bytes what to send
   */
  public send(bytes: readonly number[]): void {
    this.socket?.write(Uint8Array.from(bytes))
    this.socket?.flush()
  }

  /**
   * Waits for a number of bytes and takes them
   * @param count how many
   */
  public async take(count: number): Promise<number[]> {
    while (this.received.length < count) {
      await new Promise<void>((resolve: () => void): void => {
        this.wake = resolve
      })
    }

    const taken = this.received.subarray(0, count)
    this.received = this.received.subarray(count)

    return [...taken]
  }
}

const refusals: string[] = []

const server: ServerChannel = await new ServerBootstrap()
  .childHandler((channel: Channel): void => {
    channel.pipeline
      .addLast<TcpServerCodec>(
        'photon',
        new TcpServerCodec({
          /**
           * Makes ping answers predictable
           */
          clock: new StoppedClock(),
        }),
      )
      .addLast<Echo>('echo', new Echo())
  })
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

afterAll(async (): Promise<void> => {
  await server.close()
})

describe('Photon over TCP', (): void => {
  test('reads split and merged streams and answers pings between frames', async (): Promise<void> => {
    const wire = await Wire.open(server.port)
    const init = [0xfb, 0, 0, 0, 12, 0, 1, 0x50, 0x4f, 0x53, 0x54, 0x20]
    const event = [0xfb, 0, 0, 0, 10, 1, 0, 0xf3, 0x02, 0x07]
    const ping = [0xf0, 0x0a, 0x0b, 0x0c, 0x0d]
    const pong = [0xf0, 1, 2, 3, 4, 0x0a, 0x0b, 0x0c, 0x0d]

    wire.send(init.slice(0, 3))
    await Bun.sleep(20)
    wire.send(init.slice(3))
    expect<number[]>(await wire.take(init.length)).toEqual(init)

    wire.send([...ping, ...event, ...init, ...ping.slice(0, 2)])
    expect<number[]>(
      await wire.take(pong.length + event.length + init.length),
    ).toEqual([...pong, ...event, ...init])

    wire.send(ping.slice(2))
    expect<number[]>(await wire.take(pong.length)).toEqual(pong)
  })

  test('round trips frames and pings through the client codec', async (): Promise<void> => {
    const inbox = new Inbox()
    const channel = await new Bootstrap()
      .handler((client: Channel): void => {
        client.pipeline
          .addLast<TcpClientCodec>('photon', new TcpClientCodec())
          .addLast<Inbox>('inbox', inbox)
      })
      .connect({
        /**
         * Loopback only
         */
        hostname: '127.0.0.1',
        /**
         * The server under test
         */
        port: server.port,
      })

    const payload = Uint8Array.from([0xf3, 0x02, 0xfd, 0x00])
    await channel.writeAndFlush(Frame.of(payload, Delivery.UNRELIABLE, 1))
    const echoed = await inbox.next()
    await channel.writeAndFlush(TcpPing.of(-5))
    expect<unknown[]>([echoed, await inbox.next()]).toEqual([
      Frame.of(payload, Delivery.UNRELIABLE, 1),
      TcpPong.of(0x01020304, -5),
    ])

    await channel.close()
  })

  test('hangs up on frames that are too large or too short', async (): Promise<void> => {
    const large = await Wire.open(server.port)
    large.send([0xfb, 0x00, 0x07, 0xd0, 0x01, 0, 1, 0xf3, 0x02])
    const short = await Wire.open(server.port)
    short.send([0xfb, 0, 0, 0, 8, 0, 1, 0xf3])

    await Promise.all([large.closed, short.closed])
    expect<string[]>(refusals.toSorted()).toEqual([
      'Frame is too large',
      'Frame is too short',
    ])
  })
})
