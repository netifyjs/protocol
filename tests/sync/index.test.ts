import { afterEach, expect, spyOn, test } from 'bun:test'

import { SendQueueFullError } from '@netifyjs/netify'

import {
  BinaryProtocol,
  BrowserBinaryProtocol,
  Entity,
  Field,
  JsonProtocol,
  MessagePackProtocol,
  Opened,
  PacketDispatcher,
  ProtocolClient,
  ProtocolServer,
  ProtocolTest,
  SyncWorld,
  XmlProtocol,
  when,
  type AnyEntity,
  type LeaveReason,
  type Protocol,
  type ProtocolServerOptions,
  type Role,
  type Session,
  type WatchOptions,
} from '../../src/index.ts'
import { ProtocolClient as BrowserClient } from '../../src/browser/index.ts'
import { TestProxy, type TestWeather } from '../fixtures/proxy/index.ts'

/**
 * Player on the map
 * @class
 */
class Player extends Entity.of({
  name: Field.string({ max: 16 }),
  x: Field.quantized({ min: -1000, max: 1000, bits: 16 }),
  y: Field.quantized({ min: -1000, max: 1000, bits: 16 }),
  health: Field.uint8().default(100),
  items: Field.list<string>(Field.string({ max: 8 }), { max: 8 }).default([]),
}) {
  /**
   * Walks along the first axis
   * @param distance how far
   */
  public walk(distance: number): void {
    this.x += distance
  }
}

/**
 * Chest anyone can open
 * @class
 */
class Chest extends Entity.of({
  open: Field.boolean(),
  label: Field.string({ max: 2000 }).optional(),
}) {}

/**
 * Lets everyone who connects look at a world
 * @class
 */
class Lobby {
  /**
   * Sessions in order
   */
  public readonly sessions: Session[] = []

  /**
   * Called with each new session
   */
  public greet: (session: Session) => void = (): void => undefined

  /**
   * @param session who joined
   */
  @when<Opened>(Opened)
  public opened(session: Session): void {
    this.sessions.push(session)
    this.greet(session)
  }
}

/**
 * Server, world and what clients saw
 */
type Stage = {
  /**
   * World everyone looks at
   */
  readonly world: SyncWorld

  /**
   * Who connected
   */
  readonly lobby: Lobby

  /**
   * The server
   */
  readonly server: ProtocolServer

  /**
   * Port players connect to
   */
  readonly port: number
}

const formats: Readonly<Record<string, (role: Role) => Protocol>> = {
  binary: (role: Role): Protocol =>
    BinaryProtocol.of({ role, length: 2, opcode: 1 }),
  json: (role: Role): Protocol => JsonProtocol.of({ role }),
  msgpack: (role: Role): Protocol => MessagePackProtocol.of({ role }),
  xml: (role: Role): Protocol => XmlProtocol.of({ role }),
}

const build = (format: string, role: Role): Protocol => {
  const protocol = formats[format]?.(role)
  if (protocol === undefined) throw new Error('Format is unknown')

  return protocol.entity<Player>(1, Player).entity<Chest>(2, Chest)
}

const cleanups: (() => unknown)[] = []

afterEach(async (): Promise<void> => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const until = async (check: () => boolean, limit = 4000): Promise<void> => {
  const end = Date.now() + limit
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out')

    await new Promise<void>((resolve): void => {
      setTimeout(resolve, 5)
    })
  }
}

const pause = (time: number): Promise<void> =>
  new Promise<void>((resolve): void => {
    setTimeout(resolve, time)
  })

const stage = async (
  transport: string,
  protocol: Protocol,
  options: WatchOptions | ((session: Session) => WatchOptions) = {},
  weather: TestWeather = { loss: 0, jitter: 0 },
): Promise<Stage> => {
  const world = SyncWorld.of(protocol, {
    at: (entity: AnyEntity): Player | null =>
      entity instanceof Player ? entity : null,
    cell: 50,
  })
  const lobby = new Lobby()
  lobby.greet = (session: Session): void => {
    world.watch(
      session,
      typeof options === 'function' ? options(session) : options,
    )
  }

  const listen = { hostname: '127.0.0.1', port: 0 }
  const listeners: Pick<ProtocolServerOptions, 'tcp' | 'websocket' | 'udp'> =
    transport === 'tcp'
      ? { tcp: listen }
      : transport === 'ws'
        ? { websocket: listen }
        : { udp: listen }
  const server = await ProtocolServer.listen({
    protocol,
    dispatcher: PacketDispatcher.of().add<Lobby>(lobby),
    ...listeners,
  })
  cleanups.push((): Promise<void> => server.close())

  let port = (server.tcp ?? server.websocket ?? server.udp)?.port ?? 0
  if (transport === 'udp' && weather.loss + weather.jitter > 0) {
    const proxy = await TestProxy.udp(port, weather)
    cleanups.push((): void => {
      proxy.close()
    })
    port = proxy.port
  }

  return { world, lobby, server, port }
}

const join = async (
  transport: string,
  port: number,
  protocol: Protocol,
): Promise<ProtocolClient> => {
  const client = ProtocolClient.connect(
    `${transport}://127.0.0.1:${String(port)}`,
    { protocol, reconnect: { initialDelay: 10, maxDelay: 20 } },
  )
  cleanups.push((): void => {
    client.close()
  })
  await client.ready
  return client
}

const snapshot = (entities: Iterable<AnyEntity>): string[] =>
  [...entities]
    .map((entity: AnyEntity): string => {
      const values = entity.toJSON()
      for (const axis of ['x', 'y']) {
        const value = values[axis]
        if (typeof value === 'number') {
          values[axis] = Math.round(((value + 1000) / 2000) * 0xffff)
        }
      }

      return JSON.stringify(values)
    })
    .toSorted()

for (const transport of ['tcp', 'ws', 'udp']) {
  for (const format of ['binary', 'json', 'msgpack', 'xml']) {
    test(`shares entities over ${transport} with ${format}`, async () => {
      const { world, port } = await stage(transport, build(format, 'server'))
      const dan = world.add<Player>(new Player({ name: 'dan', x: 1, y: 2 }))
      const chest = world.add<Chest>(new Chest({ open: false, label: null }))
      const client = await join(transport, port, build(format, 'client'))
      const news: string[] = []
      client.entities.onEnter<Player>(Player, (player: Player): void => {
        news.push(`enter ${player.name} ${String(player.health)}`)
      })
      client.entities.onChange<Player>(
        Player,
        (player: Player, fields: ReadonlySet<string>): void => {
          news.push(`change ${[...fields].join()} ${player.items.join()}`)
        },
      )
      client.entities.onLeave<Player>(
        Player,
        (player: Player, reason: LeaveReason): void => {
          news.push(`leave ${player.name} ${reason}`)
        },
      )

      world.tick()
      await until((): boolean => client.entities.size === 2)
      const copy = client.entities.get(dan.id)
      expect(copy).toBeInstanceOf(Player)
      expect(snapshot([dan, chest])).toEqual(
        snapshot([
          ...client.entities.all<Player>(Player),
          ...client.entities.all<Chest>(Chest),
        ]),
      )

      dan.walk(20)
      dan.items = ['sword', 'key']
      world.tick()
      await until((): boolean => news.length === 2)
      expect(client.entities.get(dan.id)).toBe(copy)
      expect((copy as Player).x).toBeCloseTo(21, 1)

      chest.label = 'x'.repeat(2000)
      world.tick()
      await until((): boolean =>
        [...client.entities.all<Chest>(Chest)].some(
          (item: Chest): boolean => item.label?.length === 2000,
        ),
      )

      world.delete(dan)
      world.tick()
      await until((): boolean => client.entities.size === 1)
      expect(news).toEqual([
        'enter dan 100',
        'change x,items sword,key',
        'leave dan removed',
      ])
    })
  }
}

const checkChanges = async (
  options: WatchOptions,
  changes: number,
): Promise<void> => {
  const camera = options.near === undefined ? null : { x: 0, y: 0 }
  const { world, port } = await stage(
    'udp',
    build('binary', 'server'),
    camera === null ? options : { ...options, near: camera },
    { loss: 0.2, jitter: 30 },
  )
  const client = await join('udp', port, build('binary', 'client'))
  const errors: Error[] = []
  const inside = new Set<AnyEntity>()
  let confused = 0
  client.onError((error: Error): void => {
    errors.push(error)
  })
  client.entities.onEnter<Player>(Player, (player: Player): void => {
    if (inside.has(player)) confused += 1
    inside.add(player)
  })
  client.entities.onChange<Player>(Player, (player: Player): void => {
    if (!inside.has(player)) confused += 1
  })
  client.entities.onLeave<Player>(Player, (player: Player): void => {
    if (!inside.delete(player)) confused += 1
  })

  const players: Player[] = []
  const random = (size: number): number => Math.floor(Math.random() * size)
  const spot = (): number => random(2000) - 1000
  for (let round = 0; round < 400; round++) {
    if (players.length < 150 && random(3) > 0) {
      const name = `p${String(round)}`
      players.push(
        world.add<Player>(new Player({ name, x: spot(), y: spot() })),
      )
    }

    if (random(10) === 0) {
      const [gone] = players.splice(random(players.length), 1)
      if (gone !== undefined) world.delete(gone)
    }

    for (let count = 0; count < changes; count++) {
      const player = players[random(players.length)]
      if (player === undefined) continue

      const pick = random(4)
      if (pick === 0) player.health = random(256)
      else if (pick === 1) player.items = [`i${String(random(99))}`]
      else if (pick === 2) player.x = spot()
      else
        player.y = Math.max(-1000, Math.min(1000, player.y + random(40) - 20))
    }

    if (camera !== null) camera.x = Math.sin(round / 40) * 500
    world.tick()
    await pause(4)
  }

  const expected = snapshot(
    players.filter(
      (player: Player): boolean =>
        camera === null ||
        Math.hypot(player.x - camera.x, player.y - camera.y) <= 300,
    ),
  )
  const matches = (): boolean => {
    world.tick()
    return (
      JSON.stringify(snapshot(client.entities.all<Player>(Player))) ===
      JSON.stringify(expected)
    )
  }

  await until(matches)
  expect(expected.length).toBeGreaterThan(0)
  expect(inside.size).toBe(expected.length)
  expect(confused).toBe(0)
  expect(errors).toEqual([])
}

test('ends up right after random changes on a lossy network', async () => {
  await Promise.all([
    checkChanges({ near: { x: 0, y: 0 }, range: 300, margin: 0 }, 20),
    checkChanges({}, 3),
    checkChanges({ maxBytes: 100 }, 1),
  ])
}, 15_000)

test('shows what is near and leaves the rest out', async () => {
  const players: Player[] = []
  const { world, port, lobby } = await stage('tcp', build('binary', 'server'), {
    sees: (entity: AnyEntity): boolean =>
      !(entity instanceof Player) || entity.name !== 'ghost',
  })
  for (const [index, name] of ['dan', 'tom', 'ghost'].entries()) {
    players.push(world.add<Player>(new Player({ name, x: index * 60, y: 0 })))
  }

  const [dan, tom, ghost] = players
  if (dan === undefined || tom === undefined || ghost === undefined) {
    throw new Error('Player is missing')
  }

  const client = await join('tcp', port, build('binary', 'client'))
  const [session] = lobby.sessions
  if (session === undefined) throw new Error('Session is missing')

  const reasons: string[] = []
  client.entities.onLeave<Player>(
    Player,
    (player: Player, reason: LeaveReason): void => {
      reasons.push(`${player.name} ${reason}`)
    },
  )
  const names = (): string =>
    [...client.entities.all<Player>(Player)]
      .map((player: Player): string => player.name)
      .toSorted()
      .join()

  world.tick()
  await until((): boolean => names() === 'dan,tom')

  const viewer = world.watch(session, { near: dan, range: 100, margin: 20 })
  world.tick()
  await until((): boolean => names() === 'dan,tom' && reasons.length === 2)
  expect(viewer.size).toBe(2)

  tom.x = 115
  world.tick()
  expect(viewer.has(tom)).toBe(true)

  tom.x = 125
  world.tick()
  await until((): boolean => names() === 'dan')

  tom.x = 115
  world.tick()
  expect(viewer.has(tom)).toBe(false)

  ghost.x = 5
  world.tick()
  await until((): boolean => names() === 'dan,ghost')
  expect(reasons).toEqual(['dan hidden', 'tom hidden', 'tom hidden'])

  world.unwatch(session)
  await until((): boolean => client.entities.size === 0)
  expect(world.watching).toBe(0)
})

test('skips a slow client to the newest values', async () => {
  const { world, port, lobby } = await stage('tcp', build('binary', 'server'))
  const dan = world.add<Player>(new Player({ name: 'dan', x: 0, y: 0 }))
  const client = await join('tcp', port, build('binary', 'client'))
  let changes = 0
  client.entities.onChange<Player>(Player, (): void => {
    changes += 1
  })
  world.tick()
  await until((): boolean => client.entities.size === 1)

  const channel = lobby.sessions[0]?.channel
  if (channel === undefined) throw new Error('Session is missing')

  Object.defineProperty(channel, 'isWritable', {
    value: false,
    configurable: true,
  })
  for (let health = 0; health < 50; health++) {
    dan.health = health
    world.tick()
  }

  Reflect.deleteProperty(channel, 'isWritable')
  world.tick()
  await until((): boolean => changes > 0)
  await pause(20)
  expect(changes).toBe(1)
  expect([...client.entities.all<Player>(Player)][0]?.health).toBe(49)
})

test('sends a tick again once a full queue has room', async () => {
  const { world, port, lobby } = await stage('tcp', build('binary', 'server'))
  const names = Array.from({ length: 3000 }, (_, index): string =>
    String(index),
  )
  const players = names.map((name: string): Player =>
    world.add<Player>(new Player({ name, x: 0, y: 0 })),
  )
  const client = await join('tcp', port, build('binary', 'client'))
  const [session] = lobby.sessions
  if (session === undefined) throw new Error('Session is missing')

  const send = spyOn(session, 'send')
  const full = (): never => {
    throw new SendQueueFullError()
  }

  const right = (): boolean =>
    snapshot(client.entities.all<Player>(Player)).join() ===
    snapshot(world.all()).join()

  send.mockImplementationOnce(full)
  world.tick()
  expect(client.entities.size).toBe(0)

  world.tick()
  world.tick()
  await until(right)

  for (const player of players) player.health = 7
  send.mockImplementationOnce(full)
  world.tick()
  for (const player of players.splice(0, 10)) world.delete(player)
  world.tick()
  world.tick()
  await until(right)
})

test('spreads a big world over several ticks', async () => {
  const { world, port } = await stage('tcp', build('binary', 'server'), {
    maxBytes: 1000,
  })
  for (let index = 0; index < 200; index++) {
    world.add<Player>(new Player({ name: `p${String(index)}`, x: 0, y: 0 }))
  }

  const client = await join('tcp', port, build('binary', 'client'))
  world.tick()
  await until((): boolean => client.entities.size > 0)
  expect(client.entities.size).toBeLessThan(100)

  await until((): boolean => {
    world.tick()
    return client.entities.size === 200
  })
})

for (const transport of ['tcp', 'udp']) {
  test(`keeps entities across a dropped ${transport} connection`, async () => {
    const server = build('binary', 'server').resumable()
    const protocol = build('binary', 'client').resumable()
    const { world, port } = await stage(transport, server)
    const proxy = await (transport === 'tcp'
      ? TestProxy.tcp(port)
      : TestProxy.udp(port))
    cleanups.push((): void => {
      proxy.close()
    })
    const dan = world.add<Player>(new Player({ name: 'dan', x: 0, y: 0 }))
    const tom = world.add<Player>(new Player({ name: 'tom', x: 0, y: 0 }))
    const client = ProtocolClient.connect(
      `${transport}://127.0.0.1:${String(proxy.port)}`,
      {
        protocol,
        reconnect: { initialDelay: 10, maxDelay: 20 },
        reliable: { timeout: 300, keepalive: 50 },
      },
    )
    cleanups.push((): void => {
      client.close()
    })
    let leaves = 0
    let returned = false
    client.entities.onLeave<Player>(Player, (): void => {
      leaves += 1
    })
    client.onReturn((): void => {
      returned = true
    })
    await client.ready
    world.tick()
    await until((): boolean => client.entities.size === 2)

    const copy = client.entities.get(dan.id)
    proxy.cut()
    for (let health = 0; health < 20; health++) {
      dan.health = health
      world.tick()
      await pause(2)
    }

    world.delete(tom)
    await until((): boolean => {
      world.tick()
      return returned && client.entities.size === 1
    })
    await until((): boolean => {
      world.tick()
      return (copy as Player).health === 19
    })
    expect(client.entities.get(dan.id)).toBe(copy)
    expect(leaves).toBe(1)
  })
}

test('clears entities once the session ends', async () => {
  const { world, port, server } = await stage('tcp', build('binary', 'server'))
  world.add<Player>(new Player({ name: 'dan', x: 0, y: 0 }))
  const client = await join('tcp', port, build('binary', 'client'))
  const reasons: string[] = []
  client.entities.onLeave<Player>(
    Player,
    (_player: Player, reason: LeaveReason): void => {
      reasons.push(reason)
    },
  )
  world.tick()
  await until((): boolean => client.entities.size === 1)

  await server.close()
  await until((): boolean => reasons.length === 1)
  expect(reasons).toEqual(['closed'])
  world.tick()
  expect(world.watching).toBe(0)
})

test('reaches browser clients and leaves out ones without entities', async () => {
  const versioned = (role: Role): Protocol =>
    BinaryProtocol.of({ role, length: 2, opcode: 1 }).versioned({ version: 1 })
  const protocol = versioned('server').entity<Player>(1, Player)
  const { world, lobby, port } = await stage('ws', protocol)
  const watched: boolean[] = []
  lobby.greet = (session: Session): void => {
    watched.push(world.supports(session))
    expect(session.has('_sync')).toBe(false)
    if (world.supports(session)) world.watch(session)
  }
  world.add<Player>(new Player({ name: 'dan', x: 0, y: 0 }))

  const url = `ws://127.0.0.1:${String(port)}`
  const browser = BrowserClient.connect(url, {
    protocol: BrowserBinaryProtocol.of({ length: 2, opcode: 1 })
      .handshake({ versions: [1] })
      .entity<Player>(1, Player),
    reconnect: false,
  })
  cleanups.push((): void => {
    browser.close()
  })
  await browser.ready
  world.tick()
  await until((): boolean => browser.entities.size === 1)
  expect([...browser.entities.all<Player>(Player)][0]?.name).toBe('dan')

  const plain = await join('ws', port, versioned('client'))
  expect(plain.connected).toBe(true)
  expect(watched).toEqual([true, false])
  expect((): unknown => plain.entities).toThrow('Protocol has no entities')

  const [, second] = lobby.sessions
  if (second === undefined) throw new Error('Session is missing')
  expect((): unknown => world.watch(second)).toThrow('Client has no entities')
})

test('checks values where they are set', () => {
  const world = SyncWorld.of(build('binary', 'server'))
  const dan = world.add<Player>(new Player({ name: 'dan', x: 0, y: 0 }))
  expect((): void => {
    dan.x = Number.NaN
  }).toThrow()
  expect(dan.x).toBe(0)
  expect(
    (): unknown => new Player({ name: 'a'.repeat(17), x: 0, y: 0 }),
  ).toThrow()
  expect((): unknown => world.add<Player>(dan)).toThrow(
    'Entity is already in a world',
  )
  expect((): unknown => Entity.of({ id: Field.uint8() })).toThrow(
    'Field name is reserved',
  )
  expect((): unknown => Entity.of({})).toThrow('Entity has no fields')

  class Greedy extends Entity.of({ rest: Field.bytes({ prefix: 0 }) }) {}
  expect((): unknown =>
    build('binary', 'server').entity<Greedy>(3, Greedy),
  ).toThrow('Bytes need a length')
  expect((): unknown =>
    build('binary', 'server').entity<Player>(3, Player),
  ).toThrow('Entity is already registered')

  const before = dan.sync.latest
  world.tick()
  dan.x += 0.0001
  expect(dan.sync.latest).toBe(before)

  dan.x += 1
  expect(dan.sync.latest).toBe(world.now)
  expect(world.delete(dan)).toBe(true)
  expect(world.delete(dan)).toBe(false)
  expect(world.add<Player>(dan).id).toBe(2)
})

for (const transport of ['stream', 'websocket'] as const) {
  test(`works in the ${transport} test harness`, () => {
    const versioned = (role: Role): Protocol =>
      build('binary', role).versioned({ version: 1 }).resumable()
    const protocol = versioned('server')
    const world = SyncWorld.of(protocol)
    const lobby = new Lobby()
    lobby.greet = (session: Session): void => {
      world.watch(session)
    }
    const dispatcher = PacketDispatcher.of().add<Lobby>(lobby)
    expect((): unknown => ProtocolTest.open({ protocol, dispatcher })).toThrow(
      "Test needs the client's protocol",
    )

    const player = world.add<Player>(new Player({ name: 'dan', x: 0, y: 0 }))
    const harness = ProtocolTest.open({
      protocol,
      dispatcher,
      transport,
      client: versioned('client'),
    })
    world.tick()
    player.health = 5
    world.tick()

    const [copy] = harness.entities.all<Player>(Player)
    expect(copy?.health).toBe(5)
    expect(harness.readAll()).toEqual([])
  })
}

test('lists entities in the description', () => {
  const { entities, resumable } = build('json', 'server').describe()
  expect(resumable).toBe(false)
  expect(
    entities.map((entity): unknown => [entity.number, entity.type]),
  ).toEqual([
    [1, 'Player'],
    [2, 'Chest'],
  ])
})

test('one bad callback leaves everyone else in step', async () => {
  let curse: string | null = null
  const protocol = build('binary', 'server')
  let joined = 0
  const { world, port } = await stage('tcp', protocol, () => {
    joined += 1
    if (joined > 1) return {}

    return {
      sees: (entity: AnyEntity): boolean => {
        if (entity instanceof Player && entity.name === curse) {
          throw new Error('Player is cursed')
        }

        return true
      },
    }
  })
  const cursed = await join('tcp', port, build('binary', 'client'))
  const fine = await join('tcp', port, build('binary', 'client'))
  const add = (name: string): Player =>
    world.add<Player>(new Player({ name, x: 0, y: 0 }))
  add('dan')
  const tom = add('tom')
  world.tick()

  const { observers } = world.internals
  const broken = {
    ticked: (): void => undefined,
    sent: (): void => {
      throw new Error('Observer is broken')
    },
  }
  observers.add(broken)
  add('cid')
  expect(() => {
    world.tick()
  }).toThrow('Tick failed')
  observers.delete(broken)

  curse = 'pat'
  add('dan')
  add('pat')
  world.delete(tom)
  expect(() => {
    world.tick()
  }).toThrow('Tick failed')
  await until((): boolean => fine.entities.size === 4)

  curse = null
  world.tick()
  await until((): boolean => cursed.entities.size === 4)
  for (const viewer of world.internals.viewers.values()) {
    expect(viewer.size).toBe(4)
  }

  expect(snapshot(cursed.entities.all<Player>(Player))).toEqual(
    snapshot(world.all()),
  )
})

test('a view can end halfway through the tick of another', async () => {
  const { world, port, lobby } = await stage('tcp', build('binary', 'server'))
  for (let index = 0; index < 3000; index++) {
    world.add<Player>(new Player({ name: String(index), x: 0, y: 0 }))
  }

  const stays = await join('tcp', port, build('binary', 'client'))
  const leaves = await join('tcp', port, build('binary', 'client'))
  await until((): boolean => lobby.sessions.length === 2)
  const errors: Error[] = []
  stays.onError((error: Error): void => {
    errors.push(error)
  })

  const { observers } = world.internals
  observers.add({
    ticked: (): void => undefined,
    sent: (): void => {
      const [, other] = lobby.sessions
      if (other !== undefined) world.unwatch(other)
    },
  })
  await until((): boolean => {
    world.tick()
    return stays.entities.size === 3000 || errors.length > 0
  })
  expect(errors).toEqual([])
  expect(leaves.entities.size).toBe(0)
})

test('reports a broken tick once and tells every listener', () => {
  const world = SyncWorld.of(build('binary', 'server'), {
    at: (entity: AnyEntity): Player | null =>
      entity instanceof Player ? entity : null,
  })
  const heard: string[] = []
  const off = world.onTick((): void => {
    throw new Error('Listener is broken')
  })
  world.onTick((): void => {
    heard.push('tick')
  })
  world.internals.fail(new Error('Observer is broken'))
  expect((): void => {
    world.tick()
  }).toThrow('Tick failed')

  off()
  world.tick()
  expect(heard).toEqual(['tick', 'tick'])
  expect((): void => {
    world.internals.grid?.scan({ x: Number.NaN, y: 0 }, 10, 11)
  }).toThrow('Position is invalid')
})

test('leaves the old world as soon as a player looks at another', async () => {
  const protocol = build('binary', 'server')
  const { world, lobby, port } = await stage('tcp', protocol)
  const client = await join('tcp', port, build('binary', 'client'))
  const other = SyncWorld.of(protocol)
  const [session] = lobby.sessions
  if (session === undefined) throw new Error('Session is missing')

  world.add<Player>(new Player({ name: 'dan', x: 0, y: 0 }))
  world.tick()
  await until((): boolean => client.entities.size === 1)

  other.watch(session)
  expect(world.watching).toBe(0)
  other.tick()
  await until((): boolean => client.entities.size === 0)
})
