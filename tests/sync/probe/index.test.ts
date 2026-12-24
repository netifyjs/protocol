import { afterEach, expect, test } from 'bun:test'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'

import {
  BinaryProtocol,
  Entity,
  Field,
  JsonProtocol,
  Opened,
  PacketDispatcher,
  ProtocolClient,
  ProtocolServer,
  ProtocolTest,
  SyncWorld,
  when,
  type AnyEntity,
  type ProbedCosts,
  type Protocol,
  type Role,
  type Session,
} from '../../../src/index.ts'

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/**
 * Someone on the map
 * @class
 */
class Walker extends Entity.of({
  name: Field.string({ max: 40 }),
  x: Field.float32(),
  y: Field.float32(),
  gold: Field.uint64(),
}) {}

/**
 * Lets everyone who connects look around
 * @class
 */
class Lobby {
  /**
   * World they look at
   */
  private readonly world: SyncWorld

  /**
   * @param world world they look at
   */
  public constructor(world: SyncWorld) {
    this.world = world
  }

  /**
   * @param session who joined
   */
  @when<Opened>(Opened)
  public opened(session: Session<Walker>): void {
    const walker = new Walker({
      name: `walker ${String(this.world.size)}`,
      x: this.world.size * 10,
      y: 0,
      gold: 5n,
    })
    session.user = this.world.add<Walker>(walker)
    this.world.watch(session, { near: walker, range: 25 })
  }
}

/**
 * Shows everyone the whole world
 * @class
 */
class Greeter {
  /**
   * World they look at
   */
  private readonly world: SyncWorld

  /**
   * @param world world they look at
   */
  public constructor(world: SyncWorld) {
    this.world = world
  }

  /**
   * @param session who joined
   */
  @when<Opened>(Opened)
  public opened(session: Session): void {
    this.world.watch(session)
  }
}

const until = async (check: () => boolean): Promise<void> => {
  const end = Date.now() + 5000
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out')

    await new Promise<void>((resolve): void => {
      setTimeout(resolve, 5)
    })
  }
}

const build = (format: string, role: Role): Protocol =>
  (format === 'json'
    ? JsonProtocol.of({ role })
    : BinaryProtocol.of({ role, length: 2, opcode: 1 })
  ).entity<Walker>(1, Walker)

const total = (costs: ProbedCosts | null): number => {
  let sum = costs?.leaves ?? 0
  for (const kind of costs?.kinds ?? []) sum += kind.bytes
  return sum
}

const checkCosts = async (
  scheme: 'tcp' | 'ws' | 'udp',
  format: string,
): Promise<void> => {
  const protocol = build(format, 'server')
  const world = SyncWorld.of(protocol, {
    at: (entity: AnyEntity): Walker | null =>
      entity instanceof Walker ? entity : null,
  })
  const listen = { hostname: '127.0.0.1', port: 0 }
  const server = await ProtocolServer.listen({
    protocol,
    dispatcher: PacketDispatcher.of<Walker>().add<Lobby>(new Lobby(world)),
    ...(scheme === 'tcp'
      ? { tcp: listen }
      : scheme === 'ws'
        ? { websocket: listen }
        : { udp: listen }),
  })
  cleanups.push((): Promise<void> => server.close())

  const { port } = server.tcp ?? server.websocket ?? server.udp ?? { port: 0 }
  const clients: ProtocolClient[] = []
  for (let index = 0; index < 6; index++) {
    const client = ProtocolClient.connect(
      `${scheme}://127.0.0.1:${String(port)}`,
      { protocol: build(format, 'client') },
    )
    cleanups.push((): void => {
      client.close()
    })
    clients.push(client)
    await until((): boolean => world.size === index + 1)
  }

  const traffic = server.probe()
  const probe = world.probe((session: Session): string | null =>
    session.user instanceof Walker ? session.user.name : null,
  )
  expect(probe.isMapped).toBe(true)
  expect(probe.kinds).toEqual([
    { number: 1, name: 'Walker', fields: ['name', 'x', 'y', 'gold'] },
  ])

  let step = 0
  const run = async (): Promise<void> => {
    for (let turn = 0; turn < 10; turn++) {
      step += 1
      for (const entity of world.all()) {
        if (entity instanceof Walker) entity.y = step % 7
      }

      world.tick()
      await new Promise<void>((resolve): void => {
        setTimeout(resolve, 2)
      })
    }
  }

  await run()
  const { players } = probe.stats()
  expect(players.map((player) => player.name)).toContain('walker 0')
  expect(players[0]?.link).toBe(scheme === 'ws' ? 'websocket' : scheme)

  const first = players.find((player) => player.name === 'walker 0')
  expect(first?.entity).toBe(1)
  probe.pick(first?.key ?? null)
  await until((): boolean => clients[0]?.entities.size === first?.sees)

  const live = probe.live(2)
  expect(live.size).toBe(6)
  expect(live.places).toHaveLength(24)
  expect(live.view).toMatchObject({ x: 0, range: 25 })
  expect(live.visible.toSorted()).toEqual([1, 2, 3])
  expect(live.entity).toMatchObject({ id: 2, kind: 1, seen: 4 })
  expect(live.entity?.values.toSpliced(2, 1)).toEqual(['walker 1', '10', '"5"'])

  const pulse = world.pulse()
  await run()
  const stats = probe.stats()
  const sent = stats.players.find((player) => player.key === first?.key)
  expect(stats.ticks).toHaveLength(10)
  expect(sent?.bytes).toBeGreaterThan(0)
  expect(total(stats.focus)).toBeCloseTo(sent?.bytes ?? 0, 4)

  let everyone = 0
  for (const player of stats.players) everyone += player.bytes
  expect(stats.sampled).toBe(1)
  const { ticks, bytes } = pulse.take()
  expect(ticks).toHaveLength(10)
  expect(bytes).toBeGreaterThan(everyone * 0.5)
  pulse.end()

  const state = traffic.packets().find(({ name }): boolean => name === 'State')
  expect(state?.isBuiltIn).toBe(true)
  expect(state?.count).toBeGreaterThan(0)
  traffic.end()
  expect(total(stats.costs)).toBeCloseTo(everyone, 4)
  expect(stats.costs.heaviest).toHaveLength(6)

  const [cost] = stats.costs.kinds
  expect(cost?.fields[0]).toBe(0)
  expect(cost?.fields[2]).toBeCloseTo((cost?.updates ?? 0) * 4, 4)

  probe.end()
  expect(world.internals.observers.size).toBe(0)
}

test('measures who sees what and where the bytes go', async () => {
  await Promise.all([
    checkCosts('tcp', 'binary'),
    checkCosts('ws', 'json'),
    checkCosts('udp', 'binary'),
  ])
})

test('makes up for frames it leaves out', () => {
  const protocol = build('binary', 'server')
  const world = SyncWorld.of(protocol)
  const client = build('binary', 'client')
  const greeter = new Greeter(world)
  const dispatcher = PacketDispatcher.of().add<Greeter>(greeter)
  for (let count = 0; count < 100; count++) {
    ProtocolTest.open({ protocol, dispatcher, client })
  }

  const walker = world.add<Walker>(
    new Walker({ name: 'ana', x: 0, y: 0, gold: 1n }),
  )
  const probe = world.probe()
  for (let tick = 0; tick < 5; tick++) {
    walker.y += 1
    world.tick()
  }

  const { players, costs, sampled } = probe.stats()
  let sent = 0
  for (const player of players) sent += player.bytes
  expect(sent).toBeGreaterThan(0)
  expect(sampled).toBe(2)
  expect(total(costs)).toBeCloseTo(sent, 4)
  probe.end()
})

test('tells tools about each new world', () => {
  const heard: unknown[] = []
  const listen = (world: unknown): void => {
    heard.push(world)
  }
  subscribe('netifyjs:world', listen)

  const town = SyncWorld.of(build('binary', 'server'), { name: 'town' })
  const other = SyncWorld.of(build('binary', 'server'))
  unsubscribe('netifyjs:world', listen)
  SyncWorld.of(build('binary', 'server'))

  expect(heard).toEqual([town, other])
  expect([town.name, other.name]).toEqual(['town', null])
})
