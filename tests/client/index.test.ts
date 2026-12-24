import { afterEach, expect, test } from 'bun:test'
import {
  ByteBuf,
  ServerBootstrap,
  ShardLink,
  ShardMap,
  type Channel,
  type ChannelHandler,
  type ServerChannel,
} from '@netifyjs/netify'

import {
  BinaryProtocol,
  Field,
  JsonProtocol,
  MessagePackProtocol,
  Move,
  Moved,
  Opened,
  Packet,
  PacketDispatcher,
  ProtocolClient,
  ProtocolServer,
  XmlProtocol,
  on,
  when,
  type InvalidOptions,
  type Protocol,
  type ProtocolClientOptions,
  type ProtocolServerOptions,
  type Role,
  type Session,
} from '../../src/index.ts'
import {
  createCertificate,
  type Certificate,
} from '../fixtures/certificate/index.ts'
import { TestPorts } from '../fixtures/ports/index.ts'

/**
 * Line of chat
 * @class
 */
class Chat extends Packet.of({ text: Field.string({ max: 2000 }) }) {}

/**
 * Line of chat that may be longer
 * @class
 */
class Shout extends Packet.of({ text: Field.string({ max: 5000 }) }) {}

/**
 * Greets with a line that's too long and one that isn't
 * @class
 */
class Crier {
  /**
   * @param session who joined
   */
  @when<Opened>(Opened)
  public opened(session: Session): void {
    session.send(Shout.of({ text: 'x'.repeat(3000) }))
    session.send(Shout.of({ text: 'ok' }))
  }
}

/**
 * Asks for a number twice as big
 * @class
 */
class Double extends Packet.of({ value: Field.int32() }) {}

/**
 * Number twice as big
 * @class
 */
class Doubled extends Packet.of({ value: Field.int32() }) {}

/**
 * Asks the server to hang up
 * @class
 */
class Kick extends Packet.of({ reason: Field.string({ max: 32 }) }) {}

/**
 * Answers everything the tests send
 * @class
 */
class Echo {
  /**
   * Sends a line back twice
   * @param session who sent it
   * @param packet line of chat
   */
  @on<Chat>(Chat)
  public chat(session: Session, packet: Chat): void {
    session.sendMany([packet, Chat.of({ text: `${packet.text}!` })])
  }

  /**
   * Doubles a number
   * @param _session who asked
   * @param packet number to double
   */
  @on<Double>(Double)
  public double(_session: Session, packet: Double): Doubled {
    if (packet.value < 0) throw new Error('Too small')

    return Doubled.of({ value: packet.value * 2 })
  }

  /**
   * Hangs up
   * @param session who asked
   */
  @on<Kick>(Kick)
  public async kick(session: Session): Promise<void> {
    await session.close()
  }
}

/**
 * Builds one end of a protocol
 * @param role which end
 * @param version newest version it speaks
 */
type Build = (role: Role, version?: number) => Protocol

const binary: Build = (role: Role, version = 3): Protocol =>
  BinaryProtocol.of({ role, length: 2, opcode: 1 })
    .add<Chat>(1, Chat)
    .add<Double>(2, Double)
    .add<Doubled>(3, Doubled)
    .add<Kick>(4, Kick)
    .versioned({ version, features: ['emoji'] })
    .rpc()

const named = <P extends JsonProtocol | MessagePackProtocol | XmlProtocol>(
  protocol: P,
): Protocol =>
  protocol
    .add<Chat>('chat', Chat)
    .add<Double>('double', Double)
    .add<Doubled>('doubled', Doubled)
    .add<Kick>('kick', Kick)
    .versioned({ version: 3, features: ['emoji'] })
    .rpc()

const formats: readonly (readonly [string, Build])[] = [
  ['binary', binary],
  ['json', (role: Role): Protocol => named(JsonProtocol.of({ role }))],
  [
    'msgpack',
    (role: Role): Protocol => named(MessagePackProtocol.of({ role })),
  ],
  ['xml', (role: Role): Protocol => named(XmlProtocol.of({ role }))],
]

const cleanups: (() => unknown)[] = []

const serve = async (
  listen: Pick<ProtocolServerOptions, 'tcp' | 'websocket' | 'udp'>,
  build: Build = binary,
): Promise<ProtocolServer> => {
  const server = await ProtocolServer.listen({
    protocol: build('server'),
    dispatcher: PacketDispatcher.of().add<Echo>(new Echo()),
    ...listen,
  })
  cleanups.push((): Promise<void> => server.close())
  return server
}

const connect = (
  url: string,
  options: Partial<ProtocolClientOptions> = {},
  build: Build = binary,
): ProtocolClient => {
  const client = ProtocolClient.connect(url, {
    protocol: build('client'),
    ...options,
  } as ProtocolClientOptions)
  cleanups.push((): void => {
    client.close()
  })
  return client
}

const failureOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    (): string => '',
    (error: unknown): string => (error instanceof Error ? error.message : ''),
  )

afterEach(async (): Promise<void> => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const pause = (time: number): Promise<void> =>
  new Promise<void>((resolve): void => {
    setTimeout(resolve, time)
  })

const until = async (check: () => boolean): Promise<void> => {
  const end = Date.now() + 4000
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out')

    await pause(5)
  }
}

const local = { hostname: '127.0.0.1', port: 0 }

for (const [name, build] of formats) {
  test(`talks ${name} over TCP, WebSocket and reliable UDP from one server`, async (): Promise<void> => {
    const server = await serve(
      { tcp: local, websocket: local, udp: local },
      build,
    )
    const urls = [
      `tcp://127.0.0.1:${String(server.tcp?.port)}`,
      `ws://127.0.0.1:${String(server.websocket?.port)}/play`,
      `udp://127.0.0.1:${String(server.udp?.port)}`,
    ]

    await Promise.all(
      urls.map(async (url: string): Promise<void> => {
        const client = connect(url, {}, build)
        const heard: string[] = []
        client.on<Chat>(Chat, (packet: Chat): void => {
          heard.push(packet.text)
        })
        const inbox = client.inbox()
        await client.ready

        expect<number | null>(client.version).toBe(3)
        expect<boolean>(client.has('emoji')).toBe(true)

        client.send(Chat.of({ text: 'hi' }))
        const first = await inbox.next<Chat>(Chat)
        const second = await inbox.next<Chat>(Chat)
        expect<string[]>([first.text, second.text]).toEqual(['hi', 'hi!'])
        expect<string[]>(heard).toEqual(['hi', 'hi!'])

        const doubled = await client.ask<Doubled>(Double.of({ value: 21 }))
        expect<number>(doubled.value).toBe(42)
        expect<string>(
          await failureOf(client.ask<Doubled>(Double.of({ value: -1 }))),
        ).toBe('Too small')
      }),
    )
    expect<number>(server.connections).toBe(3)

    await server.drain({ timeout: 50 })
    expect<number>(server.connections).toBe(0)
  })
}

test('talks over TLS and secure WebSockets', async (): Promise<void> => {
  const certificate: Certificate = await createCertificate()
  const server = await serve({
    tcp: { ...local, tls: certificate },
    websocket: { ...local, tls: certificate },
  })

  for (const url of [
    `tls://localhost:${String(server.tcp?.port)}`,
    `wss://localhost:${String(server.websocket?.port)}`,
  ]) {
    const client = connect(url, { tls: { ca: certificate.cert } })
    const doubled = await client.ready.then((): Promise<Doubled> =>
      client.ask<Doubled>(Double.of({ value: 4 })),
    )
    expect<number>(doubled.value).toBe(8)

    const wary = connect(url, { reconnect: false })
    expect<string>(await failureOf(wary.ready)).not.toBe('')
  }
})

test('comes back after the server hangs up', async (): Promise<void> => {
  const server = await serve({ tcp: local, websocket: local, udp: local })

  await Promise.all(
    [
      `tcp://127.0.0.1:${String(server.tcp?.port)}`,
      `ws://127.0.0.1:${String(server.websocket?.port)}`,
      `udp://127.0.0.1:${String(server.udp?.port)}`,
    ].map(async (url: string): Promise<void> => {
      const client = connect(url, { reconnect: { initialDelay: 5 } })
      const closed = Promise.withResolvers<undefined>()
      client.onClose((): void => {
        closed.resolve(undefined)
      })
      await client.ready

      const pending = client.ask<Doubled>(Kick.of({ reason: 'bye' }))
      client.send(Kick.of({ reason: 'bye' }))
      await closed.promise
      expect<string>(await failureOf(pending)).toBe('Connection closed')
      expect<boolean>(client.connected).toBe(false)
      expect<() => void>((): void => {
        client.send(Chat.of({ text: 'lost' }))
      }).toThrow('Client is not connected')

      await client.ready
      const doubled = await client.ask<Doubled>(Double.of({ value: 5 }))
      expect<number>(doubled.value).toBe(10)
    }),
  )
})

test('gives up when the version is refused or nobody answers', async (): Promise<void> => {
  const server = await serve({ tcp: local, udp: local })
  const old = connect(`tcp://127.0.0.1:${String(server.tcp?.port)}`, {
    protocol: BinaryProtocol.of({ role: 'client', length: 2, opcode: 1 })
      .add<Chat>(1, Chat)
      .versioned({ version: 9, oldest: 8 }),
  })
  const inbox = old.inbox()
  expect<string>(await failureOf(old.ready)).toBe('Version is too new')
  expect<string>(await failureOf(inbox.next<Chat>(Chat))).toBe(
    'Version is too new',
  )

  const port = server.tcp?.port ?? 0
  await server.close()

  for (const url of [
    `tcp://127.0.0.1:${String(port)}`,
    `udp://127.0.0.1:${String(port)}`,
  ]) {
    const lost = connect(url, { reconnect: false, connectTimeout: 100 })
    const errors: string[] = []
    lost.onError((error: Error): void => {
      errors.push(error.message)
    })
    expect<string>(await failureOf(lost.ready)).toBe('Connection closed')
    expect<number>(errors.length).toBe(1)
  }
})

test('refuses addresses and settings it cannot use', (): void => {
  for (const url of ['', 'http://127.0.0.1:1', 'tcp:', 'tcp://', 'nonsense']) {
    expect<() => ProtocolClient>((): ProtocolClient => connect(url)).toThrow(
      'URL is invalid',
    )
  }

  expect<() => ProtocolClient>((): ProtocolClient =>
    connect('tcp://127.0.0.1'),
  ).toThrow('URL needs a port')
  expect<() => ProtocolClient>((): ProtocolClient =>
    connect('tcp://127.0.0.1:1', { protocol: binary('server') }),
  ).toThrow('Protocol is not for clients')
  expect<() => ProtocolClient>((): ProtocolClient =>
    connect('tcp://127.0.0.1:1', { connectTimeout: 0 }),
  ).toThrow('Connect timeout is invalid')
})

test('keeps packets in an inbox for whoever waits', async (): Promise<void> => {
  const server = await serve({ tcp: local })
  const client = connect(`tcp://127.0.0.1:${String(server.tcp?.port)}`)
  await client.ready

  const inbox = client.inbox({ limit: 3 })
  const wanted = inbox.next<Chat>(Chat, {
    where: (packet: Chat): boolean => packet.text === 'b!',
  })
  client.send(Chat.of({ text: 'a' }))
  client.send(Chat.of({ text: 'b' }))
  expect<string>((await wanted).text).toBe('b!')
  expect<number>(inbox.size).toBe(3)
  inbox.clear()

  const aborter = new AbortController()
  const aborted = inbox.next<Chat>(Chat, { signal: aborter.signal })
  aborter.abort(new Error('Changed my mind'))
  expect<string>(await failureOf(aborted)).toBe('Changed my mind')
  expect<string>(await failureOf(inbox.next<Chat>(Chat, { timeout: 5 }))).toBe(
    'Packet did not arrive',
  )

  client.send(Chat.of({ text: 'c' }))
  client.send(Chat.of({ text: 'd' }))
  await client.ask<Doubled>(Double.of({ value: 1 }))
  expect<string>(await failureOf(inbox.next<Chat>(Chat))).toBe('Inbox is full')
})

/**
 * Asks to be sent to another shard
 * @class
 */
class Travel extends Packet.of({ shard: Field.uint8() }) {}

/**
 * Moves players between two shards
 * @class
 */
class Border {
  /**
   * Which shard this is
   */
  private readonly shard: number

  /**
   * @param shard which shard this is
   */
  public constructor(shard: number) {
    this.shard = shard
  }

  /**
   * Sends a player away
   * @param session who wants to go
   * @param packet where to
   */
  @on<Travel>(Travel)
  public travel(session: Session<string>, packet: Travel): Promise<void> {
    session.user = 'ada'
    return session.move(packet.shard)
  }

  /**
   * Greets a player from the other shard
   * @param session who landed
   */
  @when<Moved>(Moved)
  public landed(session: Session<string>): void {
    session.send(
      Chat.of({ text: `${session.user ?? ''}@${String(this.shard)}` }),
    )
  }
}

test('follows a player to another shard over TCP and reliable UDP', async (): Promise<void> => {
  for (const scheme of ['tcp', 'udp'] as const) {
    const base = await new TestPorts().take()
    const peers = [
      { hostname: '127.0.0.1', port: base },
      { hostname: '127.0.0.1', port: base + 1 },
    ]
    const shards = new ShardMap({ count: 2, port: base + 2 })
    const build = (role: Role): BinaryProtocol =>
      BinaryProtocol.of({ role, length: 2, opcode: 1 })
        .add<Chat>(1, Chat)
        .add<Travel>(2, Travel)

    for (const shard of [0, 1]) {
      const link = await ShardLink.open({ id: shard, peers })
      const server = await ProtocolServer.listen<string>({
        protocol: build('server').sharded({ link, shards, host: '127.0.0.1' }),
        dispatcher: PacketDispatcher.of<string>().add<Border>(
          new Border(shard),
        ),
        [scheme]: { hostname: '127.0.0.1', port: base + 2 + shard },
      })
      cleanups.push(async (): Promise<void> => {
        await server.close()
        await link.close()
      })
    }

    const client = connect(`${scheme}://127.0.0.1:${String(base + 2)}`, {
      protocol: build('client').sharded(),
    })
    const inbox = client.inbox()
    await client.ready
    client.send(Travel.of({ shard: 1 }))
    expect<string>((await inbox.next<Chat>(Chat)).text).toBe('ada@1')
  }
})

const raw = async (
  setup: (channel: Channel) => void,
): Promise<ServerChannel> => {
  const server = await new ServerBootstrap().childHandler(setup).bind(local)
  cleanups.push((): Promise<void> => server.close())
  return server
}

test('takes a break from moves that never end', async (): Promise<void> => {
  const protocol = (role: Role): BinaryProtocol =>
    BinaryProtocol.of({ role, length: 2, opcode: 1 }).add<Chat>(1, Chat)
  let visits = 0
  let port = 0
  const link = await ShardLink.open({
    id: 0,
    peers: [{ hostname: '127.0.0.1', port: 0 }],
  })
  cleanups.push((): Promise<void> => link.close())
  const sender = protocol('server').sharded({
    link,
    shards: new ShardMap({ count: 1, port: 1 }),
  })
  const server = await raw((channel: Channel): void => {
    channel.pipeline.addLast<ChannelHandler>('mover', {
      /**
       * Sends everyone straight back
       * @param context pipeline context
       */
      channelActive: (context): void => {
        visits += 1
        const move = Move.of({ host: '', port, token: 'a' })
        context.channel.writeAndFlush(sender.encode(move))
      },
    })
  })
  ;({ port } = server)

  const url = `tcp://127.0.0.1:${String(port)}`
  const calls: string[] = []
  const once = connect(url, {
    protocol: protocol('client').sharded(),
    reconnect: false,
  })
  once.onError((error: Error): void => {
    calls.push(error.message)
  })
  await new Promise<void>((resolve): void => {
    once.onClose((_code: number, reason: string): void => {
      calls.push(reason)
      resolve()
    })
  })
  expect(calls).toEqual(['Too many moves', 'Too many moves'])
  expect(visits).toBe(9)

  visits = 0
  connect(url, {
    protocol: protocol('client').sharded(),
    reconnect: { initialDelay: 20 },
  })
  await pause(500)
  expect(visits).toBeGreaterThan(9)
  expect(visits).toBeLessThan(20)
})

test('leaves nothing behind after closing early', async (): Promise<void> => {
  const got: string[] = []
  let gone = 0
  const server = await raw((channel: Channel): void => {
    channel.pipeline.addLast<ChannelHandler>('silent', {
      /**
       * Never answers the upgrade
       * @param _context pipeline context
       * @param message raw bytes
       */
      channelRead: (_context, message: unknown): void => {
        if (message instanceof ByteBuf) got.push(message.toString())
      },
      /**
       * Counts who left
       */
      channelInactive: (): void => {
        gone += 1
      },
    })
  })
  const early = connect(`ws://127.0.0.1:${String(server.port)}`)
  await until((): boolean => got.length > 0)
  early.close(1000, 'bye')
  await until((): boolean => gone === 1)
  expect(got.join('').endsWith('\r\n\r\n')).toBe(true)

  const answering = await serve({ websocket: local })
  const open = connect(`ws://127.0.0.1:${String(answering.websocket?.port)}`)
  await open.ready
  expect((): void => {
    open.close(1000, 'x'.repeat(200))
  }).toThrow()
  await until((): boolean => answering.connections === 0)

  const udp = await serve({ udp: local })
  const hasty = connect(`udp://localhost:${String(udp.udp?.port)}`)
  hasty.close()
  await pause(300)
  expect(udp.connections).toBe(0)
})

for (const scheme of ['tcp', 'udp'] as const) {
  test(`skips bad packets over ${scheme} once the versions are agreed`, async (): Promise<void> => {
    const build = (role: Role, invalid: InvalidOptions): BinaryProtocol =>
      BinaryProtocol.of({ role, length: 2, opcode: 1, invalid })
        .add<Chat | Shout>(1, role === 'client' ? Chat : Shout)
        .versioned({ version: 1 })
    const server = await ProtocolServer.listen({
      protocol: build('server', {}),
      dispatcher: PacketDispatcher.of().add<Crier>(new Crier()),
      [scheme]: local,
    })
    cleanups.push((): Promise<void> => server.close())
    const port = String(server.tcp?.port ?? server.udp?.port)
    const url = `${scheme}://127.0.0.1:${port}`

    const patient = connect(url, {
      protocol: build('client', { action: 'drop' }),
    })
    const inbox = patient.inbox()
    await patient.ready
    expect((await inbox.next<Chat>(Chat)).text).toBe('ok')
    expect(patient.connected).toBe(true)

    const errors: Error[] = []
    const strict = connect(url, {
      protocol: build('client', {}),
      reconnect: false,
    })
    strict.onError((error: Error): void => {
      errors.push(error)
    })
    await new Promise<void>((resolve): void => {
      strict.onClose((): void => {
        resolve()
      })
    })
    expect(errors.length).toBe(1)
  })
}
