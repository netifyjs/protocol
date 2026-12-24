import { afterEach, expect, test } from 'bun:test'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { zstdCompressSync } from 'node:zlib'
import {
  ByteBuf,
  ProxyProtocolHandler,
  ReliableBootstrap,
  ReliableMessage,
  ShardLink,
  ShardMap,
  type Channel,
  type ChannelHandler,
  type LaneOptions,
} from '@netifyjs/netify'

import {
  BinaryProtocol,
  BrowserJsonProtocol,
  Closed,
  DatagramCodec,
  Dropped,
  Field,
  Invalid,
  JsonProtocol,
  LaneMark,
  Opened,
  Packet,
  PacketDispatcher,
  ProtocolClient,
  ProtocolServer,
  Returned,
  SessionRegistry,
  on,
  when,
  type PacketGroup,
  type Protocol,
  type ProtocolClientOptions,
  type ProtocolServerOptions,
  type ResumeOptions,
  type Role,
  type Session,
} from '../../../src/index.ts'
import {
  Ack,
  Hello,
  Kept,
  Resume,
  Resumed,
} from '../../../src/control/index.ts'
import { resumeFeature } from '../../../src/session/resume/feature/index.ts'
import { returnFeature } from '../../../src/session/resume/return/index.ts'
import { ResumeFlow } from '../../../src/session/resume/flow/index.ts'
import {
  ResumeLog,
  type ResumeData,
} from '../../../src/session/resume/log/index.ts'
import type { LaneMode } from '../../../src/session/resume/mode/index.ts'
import type { ResumePort } from '../../../src/session/resume/port/index.ts'
import { TestPorts } from '../../fixtures/ports/index.ts'
import { TestProxy } from '../../fixtures/proxy/index.ts'

/**
 * Says who's playing
 * @class
 */
class Login extends Packet.of({ name: Field.string({ max: 32 }) }) {}

/**
 * Numbered packet both ends send
 * @class
 */
class Tick extends Packet.of({ value: Field.int32() }) {}

/**
 * Numbered packet for lanes without order
 * @class
 */
class Loot extends Packet.of({ value: Field.int32() }) {}

/**
 * Packet nobody misses
 * @class
 */
class Move extends Packet.of({ value: Field.int32() }) {}

/**
 * Number that has to stay small
 * @class
 */
class Small extends Packet.of({ value: Field.int32({ max: 10 }) }) {}

/**
 * Answers after a while
 * @class
 */
class Slow extends Packet.of({ value: Field.int32() }) {}

/**
 * Asks the server to hang up
 * @class
 */
class Kick extends Packet.of({ value: Field.int32() }) {}

/**
 * Game server that writes everything down
 * @class
 */
class Game {
  /**
   * Lifecycle events in order
   */
  public readonly log: string[] = []

  /**
   * Values received
   */
  public readonly got: number[] = []

  /**
   * Loot received
   */
  public readonly loot: number[] = []

  /**
   * Latest session, or null
   */
  public session: Session<string> | null = null

  /**
   * Everyone online, or null
   */
  public group: PacketGroup<string> | null = null

  /**
   * Slow requests that started
   */
  public started = 0

  /**
   * Lets slow handlers finish
   */
  public release: () => void = (): void => undefined

  /**
   * @param session new session
   */
  @when<Opened>(Opened)
  public opened(session: Session<string>): void {
    this.log.push('opened')
    this.session = session
    this.group?.add(session)
  }

  /**
   * @param session session that lost its connection
   */
  @when<Dropped>(Dropped)
  public dropped(session: Session<string>): void {
    this.log.push(`dropped ${session.user ?? '?'}`)
  }

  /**
   * @param session session that's back
   */
  @when<Returned>(Returned)
  public returned(session: Session<string>): void {
    this.log.push(`returned ${session.user ?? '?'}`)
  }

  /**
   * @param session session that's over
   */
  @when<Closed>(Closed)
  public closed(session: Session<string>): void {
    this.log.push(`closed ${session.user ?? '?'}`)
  }

  /**
   * @param session who logs in
   * @param packet their name
   */
  @on<Login>(Login)
  public login(session: Session<string>, packet: Login): void {
    session.user = packet.name
  }

  /**
   * @param _session who sent it
   * @param packet numbered packet
   */
  @on<Tick>(Tick)
  public tick(_session: Session<string>, packet: Tick): void {
    this.got.push(packet.value)
  }

  /**
   * @param _session who sent it
   * @param packet numbered packet
   */
  @on<Loot>(Loot)
  public looted(_session: Session<string>, packet: Loot): void {
    this.loot.push(packet.value)
  }

  /**
   * @param _session who asked
   * @param packet what to send back
   */
  @on<Slow>(Slow)
  public async slow(_session: Session<string>, packet: Slow): Promise<Tick> {
    this.started += 1
    await new Promise<void>((resolve: () => void): void => {
      this.release = resolve
    })
    return Tick.of({ value: packet.value })
  }

  /**
   * @param session who asked
   */
  @on<Kick>(Kick)
  public async kick(session: Session<string>): Promise<void> {
    await session.close()
  }
}

type Shape = {
  readonly resume?: ResumeOptions | null
  readonly version?: number
  readonly drops?: boolean
}

const register = <P extends BinaryProtocol | JsonProtocol>(
  protocol: P,
  shape: Shape,
): P => {
  if (protocol instanceof BinaryProtocol) {
    protocol
      .add<Login>(1, Login)
      .add<Tick>(2, Tick)
      .add<Loot>(3, Loot)
      .add<Move>(4, Move)
      .add<Small>(5, Small)
      .add<Slow>(6, Slow)
      .add<Kick>(7, Kick)
  } else {
    protocol
      .add<Login>('login', Login)
      .add<Tick>('tick', Tick)
      .add<Loot>('loot', Loot)
      .add<Move>('move', Move)
      .add<Small>('small', Small)
      .add<Slow>('slow', Slow)
      .add<Kick>('kick', Kick)
  }

  protocol.rpc()
  if (shape.version !== undefined)
    protocol.versioned({ version: shape.version })
  if (shape.resume !== null) protocol.resumable(shape.resume ?? {})

  return protocol
}

const binary = (role: Role, shape: Shape = {}): Protocol =>
  register<BinaryProtocol>(
    BinaryProtocol.of({
      role,
      length: 4,
      opcode: 1,
      ...(shape.drops === true ? { invalid: { action: 'drop' } } : {}),
    }),
    shape,
  )

const json = (role: Role, shape: Shape = {}): Protocol =>
  register<JsonProtocol>(JsonProtocol.of({ role }), shape)

const lanes: readonly LaneOptions[] = [
  { delivery: 'reliable-ordered' },
  { delivery: 'reliable-unordered' },
  { delivery: 'unreliable' },
]
const udp = {
  reliable: { lanes, timeout: 400, keepalive: 50 },
  lanes: {
    lanes: new Map<typeof Loot | typeof Move, number>([
      [Loot, 1],
      [Move, 2],
    ]),
  },
} as const

const cleanups: (() => unknown)[] = []

afterEach(async (): Promise<void> => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const until = async (check: () => boolean, what: string): Promise<void> => {
  const deadline = performance.now() + 2000
  while (!check()) {
    if (performance.now() > deadline) throw new Error(`Timed out: ${what}`)
    await new Promise<void>((resolve: () => void): void => {
      setTimeout(resolve, 5)
    })
  }
}

const numbers = (count: number): number[] =>
  Array.from({ length: count }, (_: unknown, index: number): number => index)

type Listen = Pick<ProtocolServerOptions, 'tcp' | 'websocket' | 'udp'>

const serve = async (
  protocol: Protocol,
  game: Game,
  listen: Listen,
): Promise<ProtocolServer<string>> => {
  const server = await ProtocolServer.listen<string>({
    protocol,
    dispatcher: PacketDispatcher.of<string>().add<Game>(game),
    ...listen,
  })
  cleanups.push((): Promise<void> => server.close())
  return server
}

const join = (url: string, options: ProtocolClientOptions): ProtocolClient => {
  const client = ProtocolClient.connect(url, {
    reconnect: { initialDelay: 10, maxDelay: 40 },
    ...options,
  })
  cleanups.push((): void => {
    client.close()
  })
  return client
}

const watch = (client: ProtocolClient): string[] => {
  const log: string[] = []
  client.onOpen((): void => void log.push('open'))
  client.onDrop((): void => void log.push('drop'))
  client.onReturn((): void => void log.push('return'))
  client.onClose((_code: number, reason: string): void => {
    log.push(`close ${reason}`)
  })
  return log
}

const transports: readonly (readonly [string, Listen])[] = [
  ['tcp', { tcp: { port: 0 } }],
  ['ws', { websocket: { port: 0 } }],
  ['udp', { udp: { port: 0, ...udp } }],
]

for (const [scheme, listen] of transports) {
  for (const [format, build] of [
    ['binary', binary],
    ['json', json],
  ] as const) {
    test(`nothing gets lost or doubled over ${scheme} with ${format}`, async () => {
      const shape = { version: format === 'json' ? 2 : undefined } as Shape
      const protocol = build('server', shape)
      const game = new Game()
      game.group = protocol.group<string>()
      const server = await serve(protocol, game, listen)
      const port =
        server.tcp?.port ?? server.websocket?.port ?? server.udp?.port ?? 0
      const proxy =
        scheme === 'udp' ? await TestProxy.udp(port) : await TestProxy.tcp(port)
      cleanups.push(proxy.close)

      const client = join(`${scheme}://127.0.0.1:${String(proxy.port)}`, {
        protocol: build('client', shape),
        ...udp,
      })
      const log = watch(client)
      const ticks: number[] = []
      const loot: number[] = []
      client.on<Tick>(
        Tick,
        (packet: Tick): void => void ticks.push(packet.value),
      )
      client.on<Loot>(
        Loot,
        (packet: Loot): void => void loot.push(packet.value),
      )
      await client.ready
      client.send(Login.of({ name: 'ada' }))

      const registry = SessionRegistry.of<string>()
      await until((): boolean => game.session?.user === 'ada', 'login')
      const session = game.session
      if (session === null) throw new Error('No session')
      registry.register('ada', session)

      let sent = 0
      const both = (count: number): void => {
        for (let index = 0; index < count; index++) {
          const packet = Tick.of({ value: sent })
          client.send(packet)
          client.send(Loot.of({ value: sent }))
          if (sent % 3 === 0) session.send(packet)
          else if (sent % 3 === 1) game.group?.send(packet)
          else registry.sendTo('ada', packet)

          game.group?.send(Loot.of({ value: sent }))
          sent += 1
        }
      }

      for (let round = 1; round <= 3; round++) {
        both(50)
        await until((): boolean => ticks.length > sent - 20, 'traffic')
        proxy.stall()
        both(20)
        const answer = client.ask<Tick>(Slow.of({ value: round }))
        proxy.cut()
        await until((): boolean => client.dropped, 'client drop')
        both(10)
        await until(
          (): boolean =>
            game.log.filter((line) => line.startsWith('returned')).length ===
            round,
          'return',
        )
        await until((): boolean => game.started === round, 'request')
        game.release()
        expect((await answer).value).toBe(round)
        await until((): boolean => game.got.length === sent, 'server ticks')
      }

      await until((): boolean => ticks.length >= sent, 'client ticks')
      await until((): boolean => loot.length >= sent, 'client loot')
      await until((): boolean => game.loot.length >= sent, 'server loot')
      expect(ticks).toEqual(numbers(sent))
      expect(game.got).toEqual(numbers(sent))
      expect(loot.toSorted((a, b) => a - b)).toEqual(numbers(sent))
      expect(game.loot.toSorted((a, b) => a - b)).toEqual(numbers(sent))
      expect(game.session).toBe(session)
      expect(log).toEqual([
        'open',
        ...numbers(3).flatMap(() => ['drop', 'return']),
      ])
      expect(game.log).toEqual([
        'opened',
        ...numbers(3).flatMap(() => ['dropped ada', 'returned ada']),
      ])

      client.close()
      await until((): boolean => game.log.at(-1) === 'closed ada', 'close')
      expect(game.group.size).toBe(0)
      expect(protocol.resume?.size).toBe(0)
    }, 20_000)
  }
}

test('a handler still running keeps its place across a drop', async () => {
  const game = new Game()
  const server = await serve(binary('server'), game, { tcp: { port: 0 } })
  const proxy = await TestProxy.tcp(server.tcp?.port ?? 0)
  cleanups.push(proxy.close)

  const client = join(`tcp://127.0.0.1:${String(proxy.port)}`, {
    protocol: binary('client'),
  })
  await client.ready
  const answer = client.ask<Tick>(Slow.of({ value: 5 }))
  await until((): boolean => game.started === 1, 'request')
  client.send(Tick.of({ value: 1 }))
  proxy.cut()
  await until((): boolean => game.log.includes('returned ?'), 'return')
  client.send(Tick.of({ value: 2 }))
  await Bun.sleep(30)
  expect(game.got).toEqual([])

  game.release()
  expect((await answer).value).toBe(5)
  await until((): boolean => game.got.length === 2, 'ticks')
  expect(game.got).toEqual([1, 2])
})

test('a player nobody saw again is closed once and starts over', async () => {
  const protocol = binary('server', { resume: { timeout: 60 } })
  const game = new Game()
  const server = await serve(protocol, game, { tcp: { port: 0 } })
  const proxy = await TestProxy.tcp(server.tcp?.port ?? 0)
  cleanups.push(proxy.close)

  const client = join(`tcp://127.0.0.1:${String(proxy.port)}`, {
    protocol: binary('client'),
    reconnect: { initialDelay: 200 },
  })
  const log = watch(client)
  await client.ready
  const first = game.session
  const answer = client.ask<Tick>(Slow.of({ value: 1 }))
  const failed = answer.catch((error: unknown): string => String(error))
  await until((): boolean => game.started === 1, 'request')
  proxy.cut()
  await until((): boolean => game.log.length === 3, 'expiry')
  await first?.closed
  expect(first?.active).toBe(false)
  expect(protocol.resume?.size).toBe(0)

  await until((): boolean => game.log.length === 4, 'new session')
  expect(await failed).toBe('Error: Session is lost')
  expect(game.log).toEqual(['opened', 'dropped ?', 'closed ?', 'opened'])
  expect(log).toEqual(['open', 'drop', 'close Session is lost', 'open'])
  expect(game.session).not.toBe(first)
})

test('a new connection takes over one the server still thinks is up', async () => {
  const game = new Game()
  const server = await serve(binary('server'), game, { tcp: { port: 0 } })
  const proxy = await TestProxy.tcp(server.tcp?.port ?? 0)
  cleanups.push(proxy.close)

  const client = join(`tcp://127.0.0.1:${String(proxy.port)}`, {
    protocol: binary('client'),
  })
  await client.ready
  const session = game.session
  proxy.orphan()
  await until((): boolean => game.log.length === 3, 'takeover')
  client.send(Tick.of({ value: 1 }))
  await until((): boolean => game.got.length === 1, 'tick')
  await until((): boolean => server.connections === 1, 'old connection')
  expect(game.session).toBe(session)
  expect(session?.active).toBe(true)
  expect(game.log).toEqual(['opened', 'dropped ?', 'returned ?'])
})

test('hanging up on purpose ends the session straight away', async () => {
  const game = new Game()
  const server = await serve(binary('server'), game, { websocket: { port: 0 } })
  const client = join(`ws://127.0.0.1:${String(server.websocket?.port ?? 0)}`, {
    protocol: binary('client'),
  })
  const log = watch(client)
  await client.ready
  client.send(Kick.of({ value: 1 }))
  await until((): boolean => game.log.length === 3, 'new session')
  expect(game.log).toEqual(['opened', 'closed ?', 'opened'])
  expect(log[1]?.startsWith('close')).toBe(true)

  await game.session?.channel.close()
  await until((): boolean => game.log.includes('dropped ?'), 'drop')
  await game.session?.close()
  expect(game.log.at(-1)).toBe('closed ?')
})

test('closing the server ends players who dropped', async () => {
  const game = new Game()
  const server = await serve(binary('server'), game, { tcp: { port: 0 } })
  const client = join(`tcp://127.0.0.1:${String(server.tcp?.port ?? 0)}`, {
    protocol: binary('client'),
    reconnect: false,
  })
  const log = watch(client)
  await client.ready
  await game.session?.channel.close()
  await until((): boolean => log.length === 3, 'client gives up')
  expect(log.slice(0, 2)).toEqual(['open', 'drop'])
  expect(game.log).toEqual(['opened', 'dropped ?'])
  await server.close()
  expect(game.log).toEqual(['opened', 'dropped ?', 'closed ?'])
})

test('reports a handler that fails after a drop on the new connection', async () => {
  const fail = Promise.withResolvers<undefined>()
  const errors: string[] = []
  let connections = 0
  const watchErrors = (session: Session): void => {
    connections += 1
    const id = String(connections)
    session.channel.pipeline.addLast<ChannelHandler>('errors', {
      /**
       * Writes down which connection heard about it
       * @param _context pipeline context
       * @param error what went wrong
       */
      exceptionCaught: (_context, error: unknown): void => {
        errors.push(`${id} ${error instanceof Error ? error.message : ''}`)
      },
    })
  }

  /**
   * Fails once it's told to
   * @class
   */
  class Clumsy {
    /**
     * @param session new session
     */
    @when<Opened>(Opened)
    public opened(session: Session): void {
      watchErrors(session)
    }

    /**
     * @param session session that's back
     */
    @when<Returned>(Returned)
    public returned(session: Session): void {
      watchErrors(session)
    }

    /**
     * @param _session who asked
     * @param _packet what for
     */
    @on<Tick>(Tick)
    public async tick(_session: Session, _packet: Tick): Promise<void> {
      connections += 10
      await fail.promise
    }
  }

  const server = await ProtocolServer.listen({
    protocol: binary('server'),
    dispatcher: PacketDispatcher.of().add<Clumsy>(new Clumsy()),
    tcp: { port: 0 },
  })
  cleanups.push((): Promise<void> => server.close())
  const proxy = await TestProxy.tcp(server.tcp?.port ?? 0)
  cleanups.push(proxy.close)
  const client = join(`tcp://127.0.0.1:${String(proxy.port)}`, {
    protocol: binary('client'),
  })
  await client.ready
  client.send(Tick.of({ value: 1 }))
  await until((): boolean => connections === 11, 'request')
  proxy.cut()
  await until((): boolean => connections === 12, 'return')
  fail.reject(new Error('Oops'))
  await until((): boolean => errors.length > 0, 'error')
  expect(errors).toEqual(['12 Oops'])
})

test('counts bytes waiting for a connection before taking more', async () => {
  const game = new Game()
  const server = await serve(binary('server'), game, { tcp: { port: 0 } })
  const client = join(`tcp://127.0.0.1:${String(server.tcp?.port ?? 0)}`, {
    protocol: binary('client', { resume: { maxBytes: 12 } }),
    reconnect: { initialDelay: 100 },
  })
  const log = watch(client)
  await client.ready
  await game.session?.channel.close()
  await until((): boolean => client.dropped, 'drop')

  client.send(Tick.of({ value: 1 }))
  expect((): void => {
    client.send(Tick.of({ value: 2 }))
  }).toThrow('Too many packets are waiting')
  await until((): boolean => game.got.length === 1, 'packet')
  expect(log.slice(0, 3)).toEqual(['open', 'drop', 'return'])
})

test('ends the session once too much has piled up', async () => {
  const protocol = binary('server', { resume: { maxPackets: 64 } })
  const game = new Game()
  const server = await serve(protocol, game, { tcp: { port: 0 } })
  const client = join(`tcp://127.0.0.1:${String(server.tcp?.port ?? 0)}`, {
    protocol: binary('client', { resume: { maxPackets: 64 } }),
    reconnect: { initialDelay: 100 },
  })
  await client.ready
  const session = game.session
  for (const value of numbers(200)) session?.send(Tick.of({ value }))
  await session?.channel.close()
  await until((): boolean => client.dropped, 'drop')

  for (const value of numbers(64)) client.send(Tick.of({ value }))
  expect((): void => {
    client.send(Tick.of({ value: 64 }))
  }).toThrow('Too many packets are waiting')

  for (const value of numbers(64)) session?.send(Tick.of({ value }))
  expect(session?.active).toBe(true)
  session?.send(Tick.of({ value: 64 }))
  await session?.closed
  expect(game.log).toEqual(['opened', 'dropped ?', 'closed ?'])
})

test('both ends carry on with a peer that never heard of resuming', async () => {
  const game = new Game()
  const server = await serve(binary('server', { version: 2 }), game, {
    tcp: { port: 0 },
  })
  const old = join(`tcp://127.0.0.1:${String(server.tcp?.port ?? 0)}`, {
    protocol: binary('client', { version: 2, resume: null }),
    reconnect: false,
  })
  await old.ready
  old.send(Tick.of({ value: 1 }))
  await until((): boolean => game.got.length === 1, 'tick')
  expect([...old.features]).toEqual([])
  old.close()
  await until((): boolean => game.log.includes('closed ?'), 'close')
  await game.session?.closed

  const plain = new Game()
  const before = await serve(
    binary('server', { version: 2, resume: null }),
    plain,
    { tcp: { port: 0 } },
  )
  const client = join(`tcp://127.0.0.1:${String(before.tcp?.port ?? 0)}`, {
    protocol: binary('client', { version: 2 }),
  })
  const log = watch(client)
  await client.ready
  client.send(Tick.of({ value: 2 }))
  await until((): boolean => plain.got.length === 1, 'tick')
  await plain.session?.channel.close()
  await until((): boolean => log.length === 3, 'reconnect')
  expect(log[1]?.startsWith('close')).toBe(true)
})

test('packets the server drops still count', async () => {
  for (const listen of [{ tcp: { port: 0 } }, { udp: { port: 0, ...udp } }]) {
    const game = new Game()
    const server = await serve(binary('server', { drops: true }), game, listen)
    const scheme = server.tcp === null ? 'udp' : 'tcp'
    const port = server.tcp?.port ?? server.udp?.port ?? 0
    const proxy =
      scheme === 'udp' ? await TestProxy.udp(port) : await TestProxy.tcp(port)
    cleanups.push(proxy.close)

    const loose = BinaryProtocol.of({ role: 'client', length: 4, opcode: 1 })
      .add<Login>(1, Login)
      .add<Tick>(2, Tick)
      .add<Slow>(5, Slow)
      .rpc()
      .resumable()
    const client = join(`${scheme}://127.0.0.1:${String(proxy.port)}`, {
      protocol: loose,
      ...udp,
    })
    await client.ready
    client.send(Slow.of({ value: 99 }))
    client.send(Tick.of({ value: 1 }))
    await until((): boolean => game.got.length === 1, 'tick')
    proxy.stall()
    client.send(Tick.of({ value: 2 }))
    client.send(Slow.of({ value: 99 }))
    client.send(Tick.of({ value: 3 }))
    proxy.cut()
    await until((): boolean => game.got.length === 3, 'replay')
    expect(game.got).toEqual([1, 2, 3])
    expect(game.log).toEqual(['opened', 'dropped ?', 'returned ?'])
  }
})

test('a bad packet in an envelope follows its own rules', async () => {
  const fields = { value: Field.int32({ max: 10 }) }
  class Fussy extends Packet.of(fields, { invalid: { action: 'emit' } }) {}

  const caught: Invalid[] = []
  class Listener {
    @when<Invalid>(Invalid)
    public invalid(_session: Session<string>, event: Invalid): void {
      caught.push(event)
    }
  }

  const shape = { length: 4, opcode: 1 } as const
  const lane = { lanes: { lanes: new Map([[Loot, 1]]) } }
  const server = await ProtocolServer.listen<string>({
    protocol: BinaryProtocol.of({ role: 'server', ...shape })
      .add<Fussy>(3, Fussy)
      .resumable(),
    dispatcher: PacketDispatcher.of<string>().add<Listener>(new Listener()),
    udp: { port: 0, ...udp },
  })
  cleanups.push((): Promise<void> => server.close())
  const client = join(`udp://127.0.0.1:${String(server.udp?.port ?? 0)}`, {
    protocol: BinaryProtocol.of({ role: 'client', ...shape })
      .add<Loot>(3, Loot)
      .resumable(),
    ...udp,
    ...lane,
  })
  await client.ready
  const bad = Loot.of({ value: 99 })
  client.send(bad)
  await until((): boolean => caught.length === 1, 'invalid')
  expect(caught[0]?.raw ?? null).toEqual(binary('server').encode(bad))
})

test('junk ends the session so it is never replayed', async () => {
  const game = new Game()
  const server = await serve(binary('server'), game, { tcp: { port: 0 } })
  const loose = BinaryProtocol.of({ role: 'client', length: 4, opcode: 1 })
    .add<Slow>(5, Slow)
    .rpc()
    .resumable()
  const client = join(`tcp://127.0.0.1:${String(server.tcp?.port ?? 0)}`, {
    protocol: loose,
  })
  await client.ready
  client.send(Slow.of({ value: 99 }))
  await until((): boolean => game.log.length === 3, 'new session')
  expect(game.log).toEqual(['opened', 'closed ?', 'opened'])
})

test('a player who lands on another shard is sent back', async () => {
  const base = await new TestPorts().take()
  const peers = [
    { hostname: '127.0.0.1', port: base },
    { hostname: '127.0.0.1', port: base + 1 },
  ]
  const shards = new ShardMap({ count: 2, port: base + 2 })
  const games = [new Game(), new Game()] as const
  const stops: (() => Promise<void>)[] = []

  for (const [id, game] of games.entries()) {
    const link = await ShardLink.open({ id, peers })
    const server = await serve(
      binary('server').sharded({ link, shards, host: '127.0.0.1' }),
      game,
      { tcp: { hostname: '127.0.0.1', port: base + 2 + id } },
    )
    const stop = async (): Promise<void> => {
      await link.close()
      await server.close()
    }

    stops.push(stop)
    cleanups.push(stop)
  }

  const balancer = await TestProxy.tcp(base + 2)
  cleanups.push(balancer.close)
  const client = join(`tcp://127.0.0.1:${String(balancer.port)}`, {
    protocol: binary('client').sharded(),
  })
  const log = watch(client)
  await client.ready
  client.send(Login.of({ name: 'ada' }))
  await until((): boolean => games[0].session?.user === 'ada', 'login')

  balancer.aim(base + 3)
  balancer.cut()
  client.send(Tick.of({ value: 1 }))
  await until((): boolean => games[0].got.length === 1, 'tick')
  expect(games[0].log).toEqual(['opened', 'dropped ada', 'returned ada'])
  expect(games[1].log).toEqual([])
  expect(log).toEqual(['open', 'drop', 'return'])

  await stops[0]?.()
  await until((): boolean => log.length === 6, 'other shard')
  expect(games[1].log).toEqual(['opened'])
  expect(log.slice(3)).toEqual(['drop', 'close Session is lost', 'open'])
})

test('browser clients come back too', async () => {
  const game = new Game()
  const server = await serve(json('server', { version: 1 }), game, {
    websocket: { port: 0 },
  })
  const proxy = await TestProxy.tcp(server.websocket?.port ?? 0)
  cleanups.push(proxy.close)

  const client = join(`ws://127.0.0.1:${String(proxy.port)}`, {
    protocol: BrowserJsonProtocol.of()
      .add<Login>('login', Login)
      .add<Tick>('tick', Tick)
      .resumable(),
    handshake: { versions: [1] },
  })
  const log = watch(client)
  const ticks: number[] = []
  client.on<Tick>(Tick, (packet: Tick): void => void ticks.push(packet.value))
  await client.ready
  client.send(Login.of({ name: 'ada' }))
  await until((): boolean => game.session?.user === 'ada', 'login')
  proxy.stall()
  for (const value of numbers(40)) {
    client.send(Tick.of({ value }))
    game.session?.send(Tick.of({ value }))
  }

  proxy.cut()
  await until((): boolean => ticks.length === 40, 'client ticks')
  await until((): boolean => game.got.length === 40, 'server ticks')
  expect(ticks).toEqual(numbers(40))
  expect(game.got).toEqual(numbers(40))
  expect(log).toEqual(['open', 'drop', 'return'])
  expect([...client.features]).toEqual([])
})

test('the log forgets what was acked and knows what it lost', () => {
  const log = new ResumeLog({ maxPackets: 64, maxBytes: 1000 })
  const data = new Uint8Array(100)
  for (let index = 0; index < 8; index++) log.record(0, data)

  expect(log.size).toBe(8)
  const has = (received: number, ahead: number[] = []): LaneMark[] => [
    LaneMark.of({ lane: 0, received, ahead }),
  ]
  log.acknowledge(has(3))
  expect(log.missing(has(3, [5])).map((frame) => frame.number)).toEqual([
    4, 6, 7, 8,
  ])

  for (let index = 0; index < 7; index++) log.record(0, data)
  expect(log.covers(has(4))).toBe(false)
  expect(log.covers(has(5))).toBe(true)
  expect(log.covers(has(16))).toBe(false)

  const other = new ResumeLog({ maxPackets: 64, maxBytes: 1000 })
  expect([2, 1, 1, 2, 4].map((number) => other.take(1, number))).toEqual([
    true,
    true,
    false,
    false,
    true,
  ])
  expect(other.marks()[0]).toMatchObject({ lane: 1, received: 2, ahead: [4] })
})

/**
 * Relay that notes which end talks
 */
type Relay = {
  /**
   * Port clients connect to
   */
  readonly port: number

  /**
   * Who spoke, a letter each time it changes
   */
  readonly turns: string[]

  /**
   * Drops everyone and starts the notes over
   */
  readonly cut: () => void
}

const relay = async (target: () => number): Promise<Relay> => {
  const turns: string[] = []
  const sockets = new Set<Socket>()
  const pass = (from: Socket, to: Socket, who: string): void => {
    sockets.add(from)
    from.on('error', (): undefined => undefined)
    from.on('close', (): void => void to.destroy())
    from.on('data', (data: Buffer): void => {
      if (turns.at(-1) !== who) turns.push(who)
      to.write(data)
    })
  }

  const server = createServer((client: Socket): void => {
    const upstream = connect(target(), '127.0.0.1')
    pass(client, upstream, 'c')
    pass(upstream, client, 's')
  })
  await new Promise<void>((resolve: () => void): void => {
    server.listen(0, '127.0.0.1', resolve)
  })

  const cut = (): void => {
    for (const socket of sockets) socket.destroy()

    sockets.clear()
    turns.length = 0
  }

  cleanups.push((): void => {
    cut()
    server.close()
  })
  return { port: (server.address() as AddressInfo).port, turns, cut }
}

test('strangers make room before players do', async () => {
  const game = new Game()
  const protocol = binary('server', { resume: { maxDropped: 3 } })
  const server = await serve(protocol, game, { tcp: { port: 0 } })
  const url = `tcp://127.0.0.1:${String(server.tcp?.port ?? 0)}`
  for (const name of ['ada', '', '', '']) {
    const client = join(url, {
      protocol: binary('client'),
      reconnect: { initialDelay: 5000 },
    })
    await client.ready
    if (name !== '') client.send(Login.of({ name }))
    await until(
      (): boolean => name === '' || game.session?.user === name,
      'login',
    )
    await game.session?.channel.close()
    await until((): boolean => client.dropped, 'drop')
  }

  expect(protocol.resume?.dropped).toBe(3)
  expect(game.log.filter((line) => line.startsWith('closed'))).toEqual([
    'closed ?',
  ])
})

test('one address only holds so many dropped sessions', async () => {
  for (const [scheme, listen] of transports) {
    const game = new Game()
    const resume = { maxDroppedPerAddress: 2 }
    const protocol = binary('server', { resume })
    const server = await serve(protocol, game, listen)
    const port =
      server.tcp?.port ?? server.websocket?.port ?? server.udp?.port ?? 0
    for (const name of ['ada', '', 'bob']) {
      const proxy =
        scheme === 'udp' ? await TestProxy.udp(port) : await TestProxy.tcp(port)
      cleanups.push(proxy.close)
      const client = join(`${scheme}://127.0.0.1:${String(proxy.port)}`, {
        protocol: binary('client'),
        ...udp,
        reconnect: { initialDelay: 5000 },
      })
      await client.ready
      if (name !== '') client.send(Login.of({ name }))
      await until(
        (): boolean => name === '' || game.session?.user === name,
        'login',
      )

      proxy.stall()
      proxy.cut()
      const dropped = `dropped ${name === '' ? '?' : name}`
      await until((): boolean => game.log.includes(dropped), 'drop')
    }

    expect(game.log.filter((line) => line.startsWith('closed'))).toEqual([
      'closed ?',
    ])
    expect(protocol.resume?.dropped).toBe(2)
  }
})

test('one address only gets so many lookups, through a proxy or not', async () => {
  const asked: string[] = []
  const server = await ProtocolServer.listen<string>({
    protocol: binary('server', { resume: { maxLookupsPerAddress: 2 } }),
    dispatcher: PacketDispatcher.of<string>().add<Game>(new Game()),
    sessions: {
      put: (): Promise<void> => Promise.resolve(),
      take: (key: string): Promise<null> => {
        asked.push(key)
        return Promise.resolve(null)
      },
    },
    tcp: {
      port: 0,
      setup: (channel: Channel): void => {
        channel.pipeline.addLast<ProxyProtocolHandler>(
          'proxy',
          new ProxyProtocolHandler({ trustedProxies: ['127.0.0.1'] }),
        )
      },
    },
  })
  cleanups.push((): Promise<void> => server.close())

  const answers: boolean[] = []
  for (const from of ['10.0.0.1', '10.0.0.1', '10.0.0.1', '10.0.0.2']) {
    const socket = connect(server.tcp?.port ?? 0, '127.0.0.1')
    socket.write(`PROXY TCP4 ${from} 10.0.0.9 5000 7000\r\n`)
    const token = randomBytes(16).toString('base64url')
    const resume = binary('client').encode(Resume.of({ token, marks: [] }))
    socket.write(resume ?? '')
    const answer = await Promise.race([
      once(socket, 'data').then((): boolean => true),
      once(socket, 'close').then((): boolean => false),
    ])
    answers.push(answer)
    socket.destroy()
  }

  expect(answers).toEqual([true, true, false, true])
  expect(asked.length).toBe(3)
})

test('a peer without an ordered lane leaves nothing behind', async () => {
  const protocol = binary('server')
  const server = await serve(protocol, new Game(), {
    udp: { port: 0, reliable: { lanes: [{ delivery: 'reliable-unordered' }] } },
  })
  const peer = await new ReliableBootstrap()
    .options({ lanes: [{ delivery: 'reliable-unordered' }] })
    .connect({ hostname: '127.0.0.1', port: server.udp?.port ?? 0 })
  cleanups.push((): Promise<void> => peer.channel.close())
  const resume = Resume.of({ token: '', marks: [] })
  peer.peer.send(0, binary('client').encode(resume) ?? new Uint8Array(0))
  await new Promise<void>((resolve: () => void): void => {
    setTimeout(resolve, 100)
  })
  expect(protocol.resume?.size).toBe(0)
})

test('a gap closes however much arrived past it', () => {
  const log = new ResumeLog(ResumeLog.limits({}))
  for (let number = 2; number <= 1025; number++) log.take(1, number)

  expect(() => log.take(1, 1026)).toThrow('Too many packets are missing')
  expect(log.take(1, 1)).toBe(true)
  expect(log.marks()[0]).toMatchObject({ lane: 1, received: 1025, ahead: [] })
})

test('a slow lane keeps its packets while others move on', () => {
  const log = new ResumeLog({ maxPackets: 64, maxBytes: 100_000 })
  const data = new Uint8Array(10)
  log.record(1, data)
  for (let sent = 1; sent <= 200; sent++) {
    log.record(0, data)
    if (sent % 16 !== 0) continue

    log.acknowledge([LaneMark.of({ lane: 0, received: sent, ahead: [] })])
  }

  expect(log.covers([LaneMark.of({ lane: 0, received: 200, ahead: [] })])).toBe(
    true,
  )
  expect(log.missing([]).filter((frame) => frame.lane === 1)).toHaveLength(1)
})

/**
 * Connection that writes down what goes out
 */
type Wire = ResumePort & {
  /**
   * Packets sent
   */
  readonly sent: object[]
}

const wire = (mode: LaneMode, protocol: Protocol): Wire => {
  const sent: object[] = []
  const decode = (bytes: Uint8Array): object =>
    DatagramCodec.packet(protocol, ByteBuf.wrap(bytes))
  return {
    sent,
    isOpen: true,
    control: 0,
    modeOf: (lane: number): LaneMode => (lane === 0 ? 'counted' : mode),
    encode: (packet: object): ResumeData =>
      protocol.encode(packet) ?? new Uint8Array(0),
    decode,
    transmit: (_lane: number, data: ResumeData): void => {
      if (typeof data !== 'string') sent.push(decode(data))
    },
  }
}

const attached = (port: Wire): ResumeFlow => {
  const flow = new ResumeFlow(new ResumeLog(ResumeLog.limits({})))
  flow.attach(port)
  return flow
}

const wrapped = (packet: object, number = 1): Kept => {
  const body = binary('server').encode(packet) ?? new Uint8Array(0)
  return Kept.of({ number, body })
}

test('packets only pass on the kind of lane they belong on', () => {
  const tick = Tick.of({ value: 1 })
  const flow = attached(wire('numbered', binary('server')))
  expect(flow.receive(1, wrapped(tick))).toEqual(tick)
  expect(() => flow.receive(1, tick)).toThrow('Packet has no number')
  expect(() => flow.receive(0, wrapped(tick))).toThrow('Lane has no numbers')
  expect(() =>
    flow.receive(1, wrapped(Ack.of({ ping: false, marks: [] }), 2)),
  ).toThrow('Packet belongs outside')
})

test('one answer covers every ping since the last packet', () => {
  const port = wire('numbered', binary('server'))
  const flow = attached(port)
  const ping = Ack.of({ ping: true, marks: [] })
  for (let count = 0; count < 50; count++) flow.receive(0, ping)

  expect(port.sent).toHaveLength(0)
  flow.receive(0, Tick.of({ value: 1 }))
  expect(port.sent).toHaveLength(1)
  flow.receive(0, Tick.of({ value: 2 }))
  for (let count = 0; count < 50; count++) flow.receive(0, ping)

  expect(port.sent).toHaveLength(2)
})

test('starts over for a client that agreed on other features', async () => {
  const build = (role: Role, features: readonly string[]): Protocol =>
    BinaryProtocol.of({ role, length: 4, opcode: 1 })
      .versioned({ version: 1, features })
      .resumable()
  const server = await serve(build('server', ['a', 'b']), new Game(), {
    tcp: { port: 0 },
  })
  const greet = async (features: string[], token: string): Promise<Resumed> => {
    const protocol = build('client', features)
    const hello = Hello.of({
      newest: 1,
      oldest: 1,
      features: [...features, resumeFeature, returnFeature],
    })
    const socket = connect(server.tcp?.port ?? 0, '127.0.0.1')
    const buffer = ByteBuf.allocate(256)
    try {
      for (const packet of [hello, Resume.of({ token, marks: [] })]) {
        socket.write(protocol.encode(packet) ?? new Uint8Array(0))
      }

      for (;;) {
        const [chunk] = (await once(socket, 'data')) as [Buffer]
        buffer.writeBytes(chunk)
        for (;;) {
          const packet = protocol.decode(buffer)
          if (packet instanceof Resumed) return packet
          if (packet === null) break
        }
      }
    } finally {
      socket.destroy()
    }
  }

  const { token } = await greet(['a'], '')
  expect((await greet(['a'], token)).known).toBe(true)
  expect((await greet(['b'], token)).known).toBe(false)
})

test('keeps built-in packets in order whatever the default lane is', async () => {
  const server = await serve(binary('server', { version: 3 }), new Game(), {
    udp: { port: 0, reliable: udp.reliable, lanes: { lane: 2 } },
  })
  const lanesUsed: number[] = []
  const { channel, peer } = await new ReliableBootstrap()
    .options(udp.reliable)
    .handler((channel): void => {
      channel.pipeline.addLast<ChannelHandler>('lanes', {
        /**
         * Notes the lane of each answer
         * @param _context pipeline context
         * @param message whatever came in
         */
        channelRead: (_context, message: unknown): void => {
          if (message instanceof ReliableMessage) lanesUsed.push(message.lane)
        },
      })
    })
    .connect({ hostname: '127.0.0.1', port: server.udp?.port ?? 0 })
  cleanups.push((): Promise<void> => channel.close())

  const hello = binary('client', { version: 1 }).handshake?.hello()
  if (hello === undefined) throw new Error('Handshake is missing')

  peer.send(0, binary('client', { version: 1 }).encode(hello) ?? '')
  await until((): boolean => lanesUsed.length > 0, 'refusal')
  expect(lanesUsed).toEqual([0])
})

test('an envelope on a stream ends the session', async () => {
  const game = new Game()
  const server = await serve(binary('server'), game, { tcp: { port: 0 } })
  const protocol = binary('client')
  const socket = connect(server.tcp?.port ?? 0, '127.0.0.1')
  const gone = once(socket, 'close')
  for (const packet of [
    Resume.of({ token: '', marks: [] }),
    wrapped(Tick.of({ value: 1 })),
  ]) {
    socket.write(protocol.encode(packet) ?? new Uint8Array(0))
  }

  socket.resume()
  await gone
  await until((): boolean => game.log.length === 2, 'close')
  expect(game.log).toEqual(['opened', 'closed ?'])
  expect(game.got).toEqual([])
})

test('an envelope never comes compressed', () => {
  const protocol = BinaryProtocol.of({
    role: 'server',
    length: 4,
    opcode: 1,
    compression: { threshold: 64 },
  }).resumable()
  const plain =
    protocol.encode(Kept.of({ number: 1, body: new Uint8Array(500) })) ??
    new Uint8Array(0)
  expect(protocol.decode(ByteBuf.wrap(plain))).toBeInstanceOf(Kept)

  const packed = zstdCompressSync(plain.subarray(5))
  const frame = Buffer.concat([Buffer.from([0, 0, 0, 0, 1]), packed])
  frame.writeUInt32BE(packed.length + 1)
  expect(() => protocol.decode(ByteBuf.wrap(frame))).toThrow(
    'Nested compression is not allowed',
  )
})

test('a versioned session takes one round trip to start or pick up', async () => {
  for (const build of [binary, json]) {
    const game = new Game()
    const server = await serve(build('server', { version: 3 }), game, {
      tcp: { port: 0 },
    })
    const { port, turns, cut } = await relay(
      (): number => server.tcp?.port ?? 0,
    )
    const client = join(`tcp://127.0.0.1:${String(port)}`, {
      protocol: build('client', { version: 3 }),
    })
    const log = watch(client)
    await client.ready
    expect(turns).toEqual(['c', 's'])

    cut()
    await until((): boolean => log.includes('return'), 'return')
    expect(turns).toEqual(['c', 's'])
    expect(log).toEqual(['open', 'drop', 'return'])
    expect(game.log).toEqual(['opened', 'dropped ?', 'returned ?'])
  }
})

test('starts over on a server that stopped resuming', async () => {
  for (const build of [binary, json]) {
    const before = new Game()
    const after = new Game()
    const first = await serve(build('server', { version: 3 }), before, {
      tcp: { port: 0 },
    })
    const second = await serve(
      build('server', { version: 3, resume: null }),
      after,
      { tcp: { port: 0 } },
    )
    let target = first.tcp?.port ?? 0
    const { port, cut } = await relay((): number => target)
    const client = join(`tcp://127.0.0.1:${String(port)}`, {
      protocol: build('client', { version: 3 }),
    })
    client.onOpen((): void => {
      client.send(Tick.of({ value: 7 }))
    })
    await client.ready

    target = second.tcp?.port ?? 0
    cut()
    await until((): boolean => after.got.includes(7), 'tick')
    await Bun.sleep(60)
    expect(client.connected).toBe(true)
  }
})
