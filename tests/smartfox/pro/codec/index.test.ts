import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  Bootstrap,
  InboundHandlerAdapter,
  ServerBootstrap,
  type Channel,
  type HandlerContext,
  type ServerChannel,
} from '@netifyjs/netify'

import { PacketDispatcher, on, type Session } from '../../../../src/index.ts'
import {
  LoginAccepted,
  LoginRefused,
  LoginRequest,
  RawReply,
  RawRequest,
  SmartFoxPro,
  type SmartFoxProCodec,
  UnknownFrame,
  raw,
} from '../../../../src/smartfox/pro/index.ts'

/**
 * A tiny game that logs people in and repeats their moves
 * @class
 */
class GameHandler {
  /**
   * Lets anyone with a name in
   * @param session the connection
   * @param packet zone, name and password
   */
  @on<LoginRequest>(LoginRequest)
  public login(session: Session<string>, packet: LoginRequest): void {
    if (packet.name.length === 0) {
      session.send(LoginRefused.of('Name is missing'))
      return
    }

    session.user = packet.name
    session.send(LoginAccepted.of(1, packet.name, false))
  }

  /**
   * Answers a move with who made it
   * @param session the connection
   * @param packet the move
   */
  @raw('move')
  public move(session: Session<string>, packet: RawRequest): void {
    session.send(
      RawReply.of(['move', session.user ?? '', ...packet.parameters]),
    )
  }
}

/**
 * Keeps every packet that reaches the end of a pipeline
 * @class
 */
class Inbox extends InboundHandlerAdapter {
  /**
   * What arrived, oldest first
   */
  public readonly packets: unknown[]

  /**
   * Messages of the errors that reached it
   */
  public readonly errors: string[]

  /**
   * Resolves the waiter once enough has arrived
   */
  private wake: () => void

  /**
   * Starts empty
   */
  public constructor() {
    super()

    this.packets = []
    this.errors = []
    this.wake = (): void => undefined
  }

  /**
   * Stores one packet
   * @param context the connection
   * @param message what arrived
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    this.packets.push(message)
    this.wake()
  }

  /**
   * Stores an error the pipeline raised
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
   * Waits for a number of packets
   * @param count how many to wait for
   */
  public async take(count: number): Promise<unknown[]> {
    while (this.packets.length < count) {
      const arrived = Promise.withResolvers<undefined>()
      this.wake = (): void => {
        arrived.resolve(undefined)
      }
      await arrived.promise
    }

    return this.packets.splice(0, count)
  }
}

const protocol = SmartFoxPro.server({ maxFrameLength: 256 })
const dispatcher = PacketDispatcher.of<string>().add<GameHandler>(
  new GameHandler(),
)
const leftovers = new Inbox()

const server: ServerChannel = await new ServerBootstrap()
  .childHandler((channel: Channel): void => {
    channel.pipeline
      .addLast<SmartFoxProCodec>('smartfox', protocol.codec())
      .addLast<PacketDispatcher<string>>('game', dispatcher)
      .addLast<Inbox>('leftovers', leftovers)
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

/**
 * A throwaway key and certificate from openssl
 */
const selfSigned = async (): Promise<{ key: string; cert: string }> => {
  const directory = await mkdtemp(join(tmpdir(), 'protocol-'))
  const keyPath = join(directory, 'key.pem')
  const certPath = join(directory, 'cert.pem')

  try {
    await Bun.$`openssl req -x509 -newkey rsa:2048 -nodes -keyout ${keyPath} -out ${certPath} -days 1 -subj /CN=localhost`.quiet()

    return {
      key: await Bun.file(keyPath).text(),
      cert: await Bun.file(certPath).text(),
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/**
 * Opens a raw socket and collects whatever the server sends
 * @param sent called with the text received so far
 */
const dial = (sent: (text: string) => void): Promise<Bun.Socket> => {
  let received = ''

  return Bun.connect({
    /**
     * Where the server listens
     */
    hostname: '127.0.0.1',
    /**
     * The port it was given
     */
    port: server.port,
    /**
     * Collects replies
     */
    socket: {
      /**
       * Adds a chunk to what's been received
       * @param socket the connection
       * @param bytes what arrived
       */
      data: (socket: Bun.Socket, bytes: Uint8Array): void => {
        received += new TextDecoder().decode(bytes)
        sent(received)
      },
    },
  })
}

afterAll(async (): Promise<void> => {
  await server.close()
})

describe('SmartFoxProCodec', (): void => {
  test('answers a raw client in the order it asked', async (): Promise<void> => {
    const done = Promise.withResolvers<string>()
    const socket = await dial((text: string): void => {
      if (text.split('\0').length > 6) done.resolve(text)
    })

    socket.write("<msg t='sys'><body action='verChk' r='0'><ver v='166' />")
    socket.write(
      "</body></msg>\0<msg t='sys'><body action='login' r='0'><login z='game'><nick><![CDATA[ana]]></nick><pword><![CDATA[]]></pword></login></body></msg>\0%xt%game%",
    )
    socket.write(
      'move%1%10%20%\0%xt%game%move%1%héllo%\0%xt%game%move%1%z%\0<policy-file-request/>\0~custom\0',
    )

    expect<string[]>((await done.promise).split('\0')).toEqual([
      "<msg t='sys'><body action='apiOK' r='0'></body></msg>",
      "<msg t='sys'><body action='logOK' r='0'><login id='1' mod='0' n='ana' /></body></msg>",
      '%xt%move%ana%10%20%',
      '%xt%move%ana%héllo%',
      '%xt%move%ana%z%',
      SmartFoxPro.defaultPolicy,
      '',
    ])
    expect<unknown[]>(await leftovers.take(1)).toEqual([
      UnknownFrame.of('~custom'),
    ])
    socket.end()
  })

  test('speaks to itself in client mode', async (): Promise<void> => {
    const inbox = new Inbox()
    const speaks = SmartFoxPro.client()

    const channel = await new Bootstrap()
      .handler((child: Channel): void => {
        child.pipeline
          .addLast<SmartFoxProCodec>('smartfox', speaks.codec())
          .addLast<Inbox>('inbox', inbox)
      })
      .connect({
        /**
         * Where the server listens
         */
        hostname: '127.0.0.1',
        /**
         * The port it was given
         */
        port: server.port,
      })

    await channel.writeAndFlush(LoginRequest.of('game', ''))
    await channel.writeAndFlush(LoginRequest.of('game', 'bo'))
    channel.writeAndFlushSync(RawRequest.of('game', 'move', 1, ['3']))

    expect<unknown[]>(await inbox.take(3)).toEqual([
      LoginRefused.of('Name is missing'),
      LoginAccepted.of(1, 'bo', false),
      RawReply.of(['move', 'bo', '3']),
    ])
    await channel.close()
  })

  test('works over TLS with a client that skips verification', async (): Promise<void> => {
    const certificate = await selfSigned()
    const inbox = new Inbox()
    const speaks = SmartFoxPro.client()

    const secure = await new ServerBootstrap()
      .options({
        /**
         * A certificate no authority signed
         */
        tls: certificate,
      })
      .childHandler((channel: Channel): void => {
        channel.pipeline
          .addLast<SmartFoxProCodec>('smartfox', protocol.codec())
          .addLast<PacketDispatcher<string>>('game', dispatcher)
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

    const channel = await new Bootstrap()
      .options({
        /**
         * Takes whatever certificate the server shows
         */
        tls: { rejectUnauthorized: false },
      })
      .handler((child: Channel): void => {
        child.pipeline
          .addLast<SmartFoxProCodec>('smartfox', speaks.codec())
          .addLast<Inbox>('inbox', inbox)
      })
      .connect({
        /**
         * Where the TLS server listens
         */
        hostname: '127.0.0.1',
        /**
         * The port it was given
         */
        port: secure.port,
      })

    await channel.writeAndFlush(LoginRequest.of('game', 'tia'))

    expect<unknown[]>(await inbox.take(1)).toEqual([
      LoginAccepted.of(1, 'tia', false),
    ])
    await channel.close()
    await secure.close()
  })

  test('drops a frame over the limit and keeps the connection', async (): Promise<void> => {
    const closed = Promise.withResolvers<undefined>()
    const socket = await Bun.connect({
      /**
       * Where the server listens
       */
      hostname: '127.0.0.1',
      /**
       * The port it was given
       */
      port: server.port,
      /**
       * Waits for the connection to end
       */
      socket: {
        /**
         * Nothing comes back
         */
        data: (): void => undefined,
        /**
         * The connection ended
         */
        close: (): void => {
          closed.resolve(undefined)
        },
      },
    })

    socket.write('%'.repeat(200))
    socket.write(`${'%'.repeat(200)}\0%xt%game%jump%1%7%\0`)

    expect<unknown[]>(await leftovers.take(1)).toEqual([
      RawRequest.of('game', 'jump', 1, ['7']),
    ])
    expect<string[]>(leftovers.errors).toEqual(['Frame is too large'])

    socket.end()
    await closed.promise
  })
})
