import { afterAll, describe, expect, test } from 'bun:test'

import {
  BinaryWebSocketFrame,
  Bootstrap,
  ContinuationWebSocketFrame,
  InboundHandlerAdapter,
  ServerBootstrap,
  type Channel,
  type HandlerContext,
  type ServerChannel,
} from '@netifyjs/netify'

import { Frame } from '../../../src/photon/frame/index.ts'
import {
  JsonText,
  PlainText,
  Subprotocol,
  WebSocketBridge,
  WebSocketNegotiation,
} from '../../../src/photon/websocket/index.ts'

/**
 * Keeps what a connection reads and hands it out in order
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
   * Notes the finished upgrade
   */
  public override channelActive(): void {
    this.push('active')
  }

  /**
   * Hands a message to whoever waits, or keeps it
   * @param _context the connection
   * @param message whatever the transport read
   */
  public override channelRead(
    _context: HandlerContext,
    message: unknown,
  ): void {
    this.push(message)
  }

  /**
   * Adds a message from outside a pipeline
   * @param message whatever arrived
   */
  public push(message: unknown): void {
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
 * Answers an init request and sends everything else straight back
 * @class
 */
class Echo extends InboundHandlerAdapter {
  /**
   * Notes what the connection negotiated
   * @param context the connection
   */
  public override channelActive(context: HandlerContext): void {
    const negotiation = WebSocketNegotiation.on(context.channel)
    if (negotiation !== null) upgrades.push(negotiation)
  }

  /**
   * Writes a message back, or an init response
   * @param context the connection
   * @param message a frame or a JSON value
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    if (!(message instanceof Frame) || message.payload[0] === 0xf3) {
      return context.writeAndFlush(message)
    }

    inits.push(new TextDecoder().decode(message.payload))
    return context.writeAndFlush(
      Frame.reliable(Uint8Array.from([0xf3, 0x01, 0x00])),
    )
  }
}

/**
 * Opens a WebSocket the way a browser does and collects its messages
 * @param path path and query to upgrade on
 * @param subprotocol name to ask for
 * @param inbox where messages go
 */
const browse = async (
  path: string,
  subprotocol: string,
  inbox: Inbox,
): Promise<WebSocket> => {
  const socket = new WebSocket(
    `ws://127.0.0.1:${String(server.port)}${path}`,
    subprotocol,
  )
  socket.binaryType = 'arraybuffer'
  socket.addEventListener('message', (event: MessageEvent<unknown>): void => {
    inbox.push(
      event.data instanceof ArrayBuffer
        ? [...new Uint8Array(event.data)]
        : event.data,
    )
  })
  await new Promise<void>((resolve: () => void): void => {
    socket.addEventListener('open', resolve)
  })

  return socket
}

const upgrades: WebSocketNegotiation[] = []
const inits: string[] = []

const server: ServerChannel = await new ServerBootstrap()
  .childHandler(
    WebSocketBridge.listener((channel: Channel): void => {
      channel.pipeline.addLast<Echo>('echo', new Echo())
    }),
  )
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

describe('Photon over WebSocket', (): void => {
  test('negotiates on any path and carries one message per binary frame', async (): Promise<void> => {
    const inbox = new Inbox()
    const socket = await browse(
      '//?libversion=4.1.8.17&sid=30&app=a%20b+c&xInit=&IPv6',
      'GpBinaryV18',
      inbox,
    )

    const post = [...new TextEncoder().encode('POST /?init=')]
    socket.send(Uint8Array.from([0xfb, 0, 0, 0, 19, 0, 1, ...post]))
    socket.send(Uint8Array.from([0xf3, 0x02, 0xe6, 0x00]))
    expect<unknown[]>([
      socket.protocol,
      await inbox.next(),
      await inbox.next(),
      inits,
    ]).toEqual([
      'GpBinaryV18',
      [0xf3, 0x01, 0x00],
      [0xf3, 0x02, 0xe6, 0x00],
      ['POST /?init='],
    ])

    const upgrade = upgrades.at(-1)
    expect<unknown[]>([
      upgrade?.subprotocol,
      upgrade?.session,
      upgrade?.query.path,
      upgrade?.query.libversion,
      upgrade?.query.sid,
      upgrade?.query.app,
      upgrade?.query.ipv6,
      upgrade?.query.xInit,
    ]).toEqual([
      Subprotocol.GP_BINARY_V18,
      null,
      '//',
      '4.1.8.17',
      30,
      'a b+c',
      true,
      true,
    ])

    socket.close()
  })

  test('joins a fragmented message and frames an init request for the client', async (): Promise<void> => {
    const inbox = new Inbox()
    const channel = await new Bootstrap()
      .handler(
        WebSocketBridge.connector(
          `ws://127.0.0.1:${String(server.port)}/?libversion=4.1.8.17&sid=30`,
          Subprotocol.GP_BINARY_V16,
          (client: Channel): void => {
            client.pipeline.addLast<Inbox>('inbox', inbox)
          },
        ),
      )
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

    const active = await inbox.next()
    await Promise.all([
      channel.write(
        new BinaryWebSocketFrame(Uint8Array.from([0xf3, 0x02]), false),
      ),
      channel.write(
        new ContinuationWebSocketFrame(Uint8Array.from([0xfd]), false),
      ),
      channel.writeAndFlush(
        new ContinuationWebSocketFrame(Uint8Array.from([0x00, 0x00]), true),
      ),
    ])
    const joined = await inbox.next()

    const post = new TextEncoder().encode('POST /?init=&app=x')
    await channel.writeAndFlush(Frame.reliable(post))
    expect<unknown[]>([
      active,
      joined,
      await inbox.next(),
      inits.at(-1),
      WebSocketNegotiation.on(channel)?.subprotocol,
      upgrades.at(-1)?.query.xInit,
    ]).toEqual([
      'active',
      Frame.reliable(Uint8Array.from([0xf3, 0x02, 0xfd, 0x00, 0x00])),
      Frame.reliable(Uint8Array.from([0xf3, 0x01, 0x00])),
      'POST /?init=&app=x',
      Subprotocol.GP_BINARY_V16,
      false,
    ])

    await channel.close()
  })

  test('frames JSON text by UTF-16 length after sending a session id', async (): Promise<void> => {
    const inbox = new Inbox()
    const socket = await browse('/my-app?libversion=4.4.0.0', 'Json', inbox)

    const greeting = await inbox.next()
    const upgrade = upgrades.at(-1)
    expect<unknown[]>([
      socket.protocol,
      greeting,
      upgrade?.subprotocol,
      upgrade?.query.app,
      upgrade?.query.libversion,
    ]).toEqual([
      'Json',
      `~m~36~m~${upgrade?.session ?? ''}`,
      Subprotocol.JSON,
      'my-app',
      '4.4.0.0',
    ])

    socket.send('~m~8~m~~j~"é😀"~m~29~m~~j~{"req":230,"vals":[1,"x"]}')
    expect<unknown[]>([await inbox.next(), await inbox.next()]).toEqual([
      '~m~8~m~~j~"é😀"',
      '~m~29~m~~j~{"req":230,"vals":[1,"x"]}',
    ])

    socket.close()
  })

  test('reads and writes JSON values on the client side', async (): Promise<void> => {
    const inbox = new Inbox()
    const channel = await new Bootstrap()
      .handler(
        WebSocketBridge.connector(
          `ws://127.0.0.1:${String(server.port)}/my-app?libversion=4.4.0.0`,
          Subprotocol.JSON,
          (client: Channel): void => {
            client.pipeline.addLast<Inbox>('inbox', inbox)
          },
        ),
      )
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

    const greeting = [await inbox.next(), await inbox.next()]
    await channel.writeAndFlush(JsonText.of({ irq: 1, vals: [1, 'é😀'] }))
    expect<unknown[]>([greeting, await inbox.next()]).toEqual([
      ['active', PlainText.of(upgrades.at(-1)?.session ?? '')],
      JsonText.of({ irq: 1, vals: [1, 'é😀'] }),
    ])

    await channel.close()
  })
})
