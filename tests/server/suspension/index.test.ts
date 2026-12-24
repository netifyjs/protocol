import { afterEach, expect, test } from 'bun:test'
import { ShardLink, ShardMap } from '@netifyjs/netify'

import {
  BinaryProtocol,
  Closed,
  Entity,
  EntityPredictor,
  Field,
  JsonProtocol,
  Opened,
  Packet,
  PacketDispatcher,
  ProtocolClient,
  ProtocolServer,
  Restored,
  Returned,
  Suspended,
  SyncWorld,
  on,
  when,
  type Protocol,
  type ProtocolClientOptions,
  type Role,
  type Session,
  type SessionStore,
  type StoredSession,
} from '../../../src/index.ts'
import { TestPorts } from '../../fixtures/ports/index.ts'
import { TestProxy } from '../../fixtures/proxy/index.ts'

/**
 * Numbered packet both ends send
 * @class
 */
class Tick extends Packet.of({ value: Field.int32() }) {}

/**
 * Takes a while to handle
 * @class
 */
class Slow extends Packet.of({ value: Field.int32() }) {}

/**
 * Question the server asks
 * @class
 */
class Ping extends Packet.of({ value: Field.int32() }) {}

/**
 * Someone in the world
 * @class
 */
class Player extends Entity.of({ name: Field.string(), gold: Field.int32() }) {}

/**
 * A step
 * @class
 */
class Step extends Packet.of({ turn: Field.uint32() }) {}

/**
 * Keeps sessions in memory
 * @class
 */
class MemoryStore implements SessionStore {
  /**
   * Sessions by key
   */
  public readonly sessions: Map<string, Uint8Array> = new Map<
    string,
    Uint8Array
  >()

  /**
   * Goes wrong this many times
   */
  public failures = 0

  /**
   * Holds up whoever takes a session
   */
  public delay = 0

  /**
   * @param sessions sessions to keep
   */
  public put(sessions: readonly StoredSession[]): Promise<void> {
    for (const { key, bytes } of sessions) this.sessions.set(key, bytes)
    return Promise.resolve()
  }

  /**
   * @param key name it was kept under
   */
  public async take(key: string): Promise<Uint8Array | null> {
    if (this.failures > 0) {
      this.failures -= 1
      throw new Error('Store is down')
    }

    await pause(this.delay)
    const bytes = this.sessions.get(key) ?? null
    this.sessions.delete(key)
    return bytes
  }
}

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
   * Latest session, or null
   */
  public session: Session<string> | null = null

  /**
   * Lets slow handlers finish
   */
  public release: () => void = (): void => undefined

  /**
   * Whether players are kept
   */
  public keeps = true

  /**
   * @param session who joined
   */
  @when<Opened>(Opened)
  public opened(session: Session<string>): void {
    this.log.push('opened')
    this.session = session
    session.user = 'ada'
  }

  /**
   * @param session who has to move on
   * @param event keeps them
   */
  @when<Suspended>(Suspended)
  public async suspended(
    session: Session<string>,
    event: Suspended,
  ): Promise<void> {
    this.log.push('suspended')
    await pause(5)
    session.send(Tick.of({ value: -1 }))
    if (this.keeps) event.keep({ name: session.user })
  }

  /**
   * @param session who's back
   * @param event what was kept
   */
  @when<Restored>(Restored)
  public restored(session: Session<string>, event: Restored): void {
    this.log.push(`restored ${JSON.stringify(event.data)}`)
    this.session = session
    session.user = 'ada'
  }

  /**
   * They dropped and came back
   */
  @when<Returned>(Returned)
  public returned(): void {
    this.log.push('returned')
  }

  /**
   * They're gone
   */
  @when<Closed>(Closed)
  public closed(): void {
    this.log.push('closed')
  }

  /**
   * @param _session who sent it
   * @param tick the packet
   */
  @on<Tick>(Tick)
  public tick(_session: Session<string>, tick: Tick): void {
    this.got.push(tick.value)
  }

  /**
   * @param session who sent it
   * @param slow the packet
   */
  @on<Slow>(Slow)
  public async slow(session: Session<string>, slow: Slow): Promise<void> {
    await new Promise<void>((resolve): void => {
      this.release = resolve
    })
    this.got.push(slow.value)
    session.send(Tick.of({ value: slow.value }))
  }
}

const cleanups: (() => unknown)[] = []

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

const build = (format: string, role: Role, version = 1): Protocol =>
  (format === 'json'
    ? JsonProtocol.of({ role })
        .add<Tick>('tick', Tick)
        .add<Slow>('slow', Slow)
        .add<Ping>('ping', Ping)
    : BinaryProtocol.of({ role, length: 2, opcode: 1 })
        .add<Tick>(1, Tick)
        .add<Slow>(2, Slow)
        .add<Ping>(3, Ping)
  )
    .versioned({ version, oldest: 1 })
    .rpc()
    .resumable({ timeout: 2000 })

const serve = async (
  scheme: string,
  protocol: Protocol,
  sessions: SessionStore,
  game: Game,
  port = 0,
): Promise<{ server: ProtocolServer<string>; port: number }> => {
  const listen = { hostname: '127.0.0.1', port }
  const server = await ProtocolServer.listen<string>({
    protocol,
    dispatcher: PacketDispatcher.of<string>().add<Game>(game),
    sessions,
    ...(scheme === 'tcp'
      ? { tcp: listen }
      : scheme === 'ws'
        ? { websocket: listen }
        : { udp: listen }),
  })
  cleanups.push((): Promise<void> => server.close())
  return {
    server,
    port: (server.tcp ?? server.websocket ?? server.udp)?.port ?? 0,
  }
}

const join = async (
  scheme: string,
  port: number,
  options: ProtocolClientOptions,
): Promise<{ client: ProtocolClient; log: string[]; got: number[] }> => {
  const client = ProtocolClient.connect(
    `${scheme}://127.0.0.1:${String(port)}`,
    { reconnect: { initialDelay: 10, maxDelay: 30 }, ...options },
  )
  const log: string[] = []
  const got: number[] = []
  client.onOpen((): void => {
    log.push('open')
  })
  client.onReturn((): void => {
    log.push('return')
  })
  client.onClose((): void => {
    log.push('close')
  })
  client.on<Tick>(Tick, (tick: Tick): void => {
    got.push(tick.value)
  })
  cleanups.push((): void => {
    client.close()
  })
  await client.ready
  return { client, log, got }
}

for (const scheme of ['tcp', 'ws', 'udp']) {
  for (const format of ['binary', 'json']) {
    test(`carries players across restarts over ${scheme} with ${format}`, async () => {
      const store = new MemoryStore()
      const games = [new Game(), new Game(), new Game()]
      let port = 0
      let up = 0
      let down = 0
      let player: Awaited<ReturnType<typeof join>> | null = null
      const sending = setInterval((): void => {
        if (player === null) return

        up += 1
        player.client.send(Tick.of({ value: up }))

        const session = games.find(
          (game: Game): boolean => game.session?.active === true,
        )?.session
        if (session === undefined || session === null) return

        down += 1
        session.send(Tick.of({ value: down }))
      }, 1)
      cleanups.push((): void => {
        clearInterval(sending)
      })

      for (const [index, game] of games.entries()) {
        const running = await serve(
          scheme,
          build(format, 'server'),
          store,
          game,
          port,
        )
        port = running.port
        player ??= await join(scheme, port, {
          protocol: build(format, 'client'),
        })
        await until((): boolean => game.got.length > 30)
        expect(game.log).toEqual([
          index === 0 ? 'opened' : 'restored {"name":"ada"}',
        ])
        if (index === games.length - 1) break

        expect(await running.server.suspend()).toBe(1)
        expect(game.log.slice(1)).toEqual(['suspended'])
      }

      clearInterval(sending)
      await pause(100)

      const heard = games.flatMap((game: Game): number[] => game.got)
      expect(heard).toEqual(heard.map((_, index): number => index + 1))
      expect(player?.log).toEqual(['open', 'return', 'return'])

      const seen = player?.got ?? []
      expect(
        seen.filter((value: number): boolean => value === -1),
      ).toHaveLength(2)

      const ticks = seen.filter((value: number): boolean => value > 0)
      expect(ticks).toEqual(ticks.map((_, index): number => index + 1))
      expect(ticks).toHaveLength(down)
      expect(heard).toHaveLength(up)
      expect(store.sessions.size).toBe(0)
    })
  }
}

for (const scheme of ['tcp', 'udp']) {
  test(`waits for running handlers over ${scheme}`, async () => {
    const store = new MemoryStore()
    const first = new Game()
    const { server, port } = await serve(
      scheme,
      build('binary', 'server'),
      store,
      first,
    )
    const { client, got } = await join(scheme, port, {
      protocol: build('binary', 'client'),
    })
    client.send(Slow.of({ value: 1 }))
    client.send(Tick.of({ value: 2 }))
    await pause(30)

    const leaving = server.suspend()
    client.send(Tick.of({ value: 3 }))
    await pause(30)
    expect(first.log).toEqual(['opened'])

    first.release()
    expect(await leaving).toBe(1)

    const second = new Game()
    await serve(scheme, build('binary', 'server'), store, second, port)
    await until((): boolean => second.got.includes(3))
    expect([...first.got, ...second.got]).toEqual([1, 2, 3])
    await until((): boolean => got.length === 2)
    expect(got).toEqual([1, -1])
  })
}

test('lets go of players nobody kept or whose handler never ends', async () => {
  const store = new MemoryStore()
  const first = new Game()
  first.keeps = false
  const { server, port } = await serve(
    'tcp',
    build('binary', 'server'),
    store,
    first,
  )
  const { client, log } = await join('tcp', port, {
    protocol: build('binary', 'client'),
  })
  expect(await server.suspend()).toBe(0)
  expect(first.log).toEqual(['opened', 'suspended', 'closed'])

  const second = new Game()
  const next = await serve(
    'tcp',
    build('binary', 'server'),
    store,
    second,
    port,
  )
  await until((): boolean => second.log.length === 1)
  await until((): boolean => log.length === 3)
  expect(second.log).toEqual(['opened'])
  expect(log).toEqual(['open', 'close', 'open'])

  client.send(Slow.of({ value: 1 }))
  await pause(30)
  expect(await next.server.suspend(50)).toBe(0)
  expect(store.sessions.size).toBe(0)
  await until((): boolean => second.log.includes('closed'))
})

test('keeps everyone else when one player goes wrong', async () => {
  const store = new MemoryStore()
  class Fragile {
    public count = 0

    @when<Suspended>(Suspended)
    public suspended(_session: Session<string>, event: Suspended): void {
      this.count += 1
      if (this.count === 1) throw new Error('Player is cursed')

      event.keep(this.count)
    }
  }

  const protocol = build('binary', 'server')
  const listen = { tcp: { hostname: '127.0.0.1', port: 0 } }
  const start = (): Promise<ProtocolServer> =>
    ProtocolServer.listen({
      protocol,
      dispatcher: PacketDispatcher.of().add<Fragile>(new Fragile()),
      sessions: store,
      ...listen,
    })
  const server = await start()
  for (let count = 0; count < 3; count++) {
    await join('tcp', server.tcp?.port ?? 0, {
      protocol: build('binary', 'client'),
      reconnect: false,
    })
  }

  const other = await start()
  cleanups.push((): Promise<void> => other.close())
  await expect(server.suspend()).rejects.toThrow('Protocol has several servers')
  expect(server.connections).toBe(3)
  await other.close()
  expect(await server.suspend()).toBe(2)
  expect(store.sessions.size).toBe(2)
})

test('tries again while the store is down', async () => {
  const store = new MemoryStore()
  const first = new Game()
  const { server, port } = await serve(
    'tcp',
    build('binary', 'server'),
    store,
    first,
  )
  const { log } = await join('tcp', port, {
    protocol: build('binary', 'client'),
  })
  await server.suspend()

  store.failures = 3
  const second = new Game()
  await serve('tcp', build('binary', 'server'), store, second, port)
  await until((): boolean => log.length === 2)
  expect(log).toEqual(['open', 'return'])
  expect(second.log).toEqual(['restored {"name":"ada"}'])
})

test('puts a session back if its player drops in the meantime', async () => {
  const store = new MemoryStore()
  const first = new Game()
  const { server, port } = await serve(
    'tcp',
    build('binary', 'server'),
    store,
    first,
  )
  const { log } = await join('tcp', port, {
    protocol: build('binary', 'client'),
  })
  await server.suspend()

  store.delay = 100
  const second = new Game()
  const next = await serve(
    'tcp',
    build('binary', 'server'),
    store,
    second,
    port,
  )
  await until((): boolean => store.sessions.size === 1)
  await until((): boolean => (next.server.tcp?.connections ?? 0) > 0)
  await pause(30)
  await next.server.close()
  await pause(150)
  expect(store.sessions.size).toBe(1)

  store.delay = 0
  const third = new Game()
  await serve('tcp', build('binary', 'server'), store, third, port)
  await until((): boolean => log.length === 2)
  expect(log).toEqual(['open', 'return'])
  expect(third.log).toEqual(['restored {"name":"ada"}'])
})

test('starts over on another protocol version and counts requests on', async () => {
  const store = new MemoryStore()
  const first = new Game()
  const { server, port } = await serve(
    'tcp',
    build('binary', 'server'),
    store,
    first,
  )
  const protocol = BinaryProtocol.of({ role: 'client', length: 2, opcode: 1 })
    .add<Tick>(1, Tick)
    .add<Slow>(2, Slow)
    .add<Ping>(3, Ping)
    .versioned({ version: 2, oldest: 1 })
    .rpc()
    .resumable()
  const { log } = await join('tcp', port, { protocol })
  const lost = first.session?.ask<Ping>(Ping.of({ value: 1 }), {
    timeout: 3000,
  })
  const refused = expect(lost).rejects.toThrow('Server is stopping')
  const before = first.session?.internals.lastCall ?? 0
  await server.suspend()
  await refused

  const second = new Game()
  const next = await serve(
    'tcp',
    build('binary', 'server'),
    store,
    second,
    port,
  )
  await until((): boolean => log.length === 2)
  expect(second.session?.internals.lastCall).toBe(before)
  await next.server.suspend()

  const third = new Game()
  await serve('tcp', build('binary', 'server', 2), store, third, port)
  await until((): boolean => third.log.length === 1)
  expect(third.log).toEqual(['opened'])
})

test('shows a restored player the new world and keeps their inputs', async () => {
  const mk = (role: Role): Protocol =>
    BinaryProtocol.of({ role, length: 2, opcode: 1 })
      .add<Step>(1, Step)
      .entity<Player>(1, Player)
      .versioned({ version: 1 })
      .resumable()

  /**
   * Puts players in a world and takes them along
   * @class
   */
  class Town {
    /**
     * The world
     */
    public readonly world: SyncWorld

    /**
     * @param world the world
     */
    public constructor(world: SyncWorld) {
      this.world = world
      world.start(10)
    }

    /**
     * @param session who's here
     * @param gold what they own
     */
    private enter(session: Session<Player>, gold: number): void {
      const player = this.world.add<Player>(new Player({ name: 'ada', gold }))
      session.user = player
      this.world.watch(session, { own: player })
    }

    /**
     * @param session who joined
     */
    @when<Opened>(Opened)
    public opened(session: Session<Player>): void {
      this.enter(session, 0)
    }

    /**
     * @param session who has to move on
     * @param event keeps them
     */
    @when<Suspended>(Suspended)
    public suspended(session: Session<Player>, event: Suspended): void {
      event.keep(session.user?.gold)
    }

    /**
     * @param session who's back
     * @param event what was kept
     */
    @when<Restored>(Restored)
    public restored(session: Session<Player>, event: Restored): void {
      this.enter(session, Number(event.data))
    }

    /**
     * @param session who walks
     * @param step the step
     */
    @on<Step>(Step)
    public step(session: Session<Player>, step: Step): void {
      if (session.user !== null) session.user.gold += 1
      this.world.confirm(session, step.turn)
    }
  }

  const store = new MemoryStore()
  const start = async (
    port: number,
  ): Promise<{ server: ProtocolServer<Player>; town: Town }> => {
    const protocol = mk('server')
    const town = new Town(SyncWorld.of(protocol))
    cleanups.push((): void => {
      town.world.stop()
    })
    const server = await ProtocolServer.listen<Player>({
      protocol,
      dispatcher: PacketDispatcher.of<Player>().add<Town>(town),
      sessions: store,
      tcp: { hostname: '127.0.0.1', port },
    })
    cleanups.push((): Promise<void> => server.close())
    return { server, town }
  }

  const first = await start(0)
  const port = first.server.tcp?.port ?? 0
  const { client } = await join('tcp', port, { protocol: mk('client') })
  const mine = (): Player | undefined =>
    client.entities.all<Player>(Player).next().value as Player | undefined
  await until((): boolean => mine() !== undefined)

  const entity = mine()
  if (entity === undefined) throw new Error('Player is missing')

  const own = EntityPredictor.of<Player, Step, 'gold'>(client, {
    entity,
    step: (player: Player): void => {
      player.gold += 1
    },
    fields: ['gold'],
  })
  client.entities.onEnter<Player>(Player, (player: Player): void => {
    own.follow(player)
  })

  const walk = async (steps: number): Promise<void> => {
    for (let count = 0; count < steps; count++) {
      own.send(Step.of({ turn: own.next }))
      await pause(2)
    }
  }

  await walk(20)
  await Promise.all([walk(100), first.server.suspend().then(() => start(port))])
  await until((): boolean => mine()?.gold === 120)
  await until((): boolean => own.waiting === 0)
  expect(own.entity.gold).toBe(120)
  expect(client.entities.size).toBe(1)
})

test('moves a player to whichever shard they land on', async () => {
  const base = await new TestPorts().take()
  const peers = [
    { hostname: '127.0.0.1', port: base },
    { hostname: '127.0.0.1', port: base + 1 },
  ]
  const shards = new ShardMap({ count: 2, port: base + 2 })
  const store = new MemoryStore()
  const start = async (
    id: number,
  ): Promise<{ server: ProtocolServer<string>; game: Game }> => {
    const link = await ShardLink.open({ id, peers })
    cleanups.push((): Promise<void> => link.close())

    const game = new Game()
    const { server } = await serve(
      'tcp',
      build('binary', 'server').sharded({ link, shards, host: '127.0.0.1' }),
      store,
      game,
      base + 2 + id,
    )
    return { server, game }
  }

  const first = await start(0)
  const second = await start(1)
  const balancer = await TestProxy.tcp(base + 2)
  cleanups.push(balancer.close)

  const { client, log } = await join('tcp', balancer.port, {
    protocol: build('binary', 'client').sharded(),
  })
  balancer.aim(base + 3)
  await first.server.suspend()
  await until((): boolean => log.length === 2)
  expect(second.game.log).toEqual(['restored {"name":"ada"}'])

  balancer.cut()
  client.send(Tick.of({ value: 1 }))
  await until((): boolean => second.game.got.length === 1)
  expect(second.game.log.slice(1)).toEqual(['returned'])
  expect(log).toEqual(['open', 'return', 'return'])

  await second.server.suspend()
  expect(store.sessions.size).toBe(1)
})

test('refuses settings that keep nothing', async () => {
  const listen = { tcp: { hostname: '127.0.0.1', port: 0 } }
  const protocol = BinaryProtocol.of({ length: 2, opcode: 1 })
  const dispatcher = PacketDispatcher.of()
  await expect(
    ProtocolServer.listen({
      protocol,
      dispatcher,
      sessions: new MemoryStore(),
      ...listen,
    }),
  ).rejects.toThrow('Sessions need resumable()')

  const server = await ProtocolServer.listen({
    protocol: BinaryProtocol.of({ length: 2, opcode: 1 }).resumable(),
    dispatcher,
    ...listen,
  })
  cleanups.push((): Promise<void> => server.close())
  await expect(server.suspend()).rejects.toThrow('Server has no session store')
  expect((): void => {
    Suspended.now().keep(undefined)
  }).toThrow('Data is not JSON')
})
