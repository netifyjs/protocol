import { afterEach, expect, spyOn, test } from 'bun:test'

import {
  BinaryProtocol,
  Entity,
  EntityPredictor,
  EntitySmoother,
  Field,
  Opened,
  Packet,
  PacketDispatcher,
  ProtocolClient,
  ProtocolServer,
  SyncWorld,
  WorldHistory,
  on,
  when,
  type Protocol,
  type Role,
  type Session,
} from '../../src/index.ts'
import { TestProxy } from '../fixtures/proxy/index.ts'

/**
 * Someone who walks around
 * @class
 */
class Walker extends Entity.of({ x: Field.float64(), hits: Field.uint8() }) {}

/**
 * One step
 * @class
 */
class Step extends Packet.of({
  turn: Field.uint32(),
  distance: Field.float64(),
}) {}

const wall = 100

const step = (walker: Walker, input: Step): void => {
  walker.x = Math.min(wall, walker.x + input.distance)
}

/**
 * Lets players walk
 * @class
 */
class Game {
  /**
   * Whoever joined last
   */
  public session: Session<Walker> | null = null

  /**
   * Their entity
   */
  public player: Walker = new Walker({ x: 0, hits: 0 })

  /**
   * World they walk in
   */
  private readonly world: SyncWorld

  /**
   * @param world world they walk in
   */
  public constructor(world: SyncWorld) {
    this.world = world
  }

  /**
   * @param session who joined
   */
  @when<Opened>(Opened)
  public opened(session: Session<Walker>): void {
    this.world.add<Walker>(this.player)
    session.user = this.player
    this.session = session
    this.world.watch(session, { own: this.player })
  }

  /**
   * @param session who walks
   * @param input the step
   */
  @on<Step>(Step)
  public walk(session: Session<Walker>, input: Step): void {
    if (session.user === null) return

    step(session.user, input)
    this.world.confirm(session, input.turn)
  }
}

const build = (role: Role): Protocol =>
  BinaryProtocol.of({ role, length: 2, opcode: 1 })
    .add<Step>(1, Step)
    .entity<Walker>(1, Walker)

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

const play = async (
  transport: string,
): Promise<{
  world: SyncWorld
  game: Game
  client: ProtocolClient
  walker: Walker
}> => {
  const protocol = build('server')
  const world = SyncWorld.of(protocol)
  const game = new Game(world)
  const listen = { hostname: '127.0.0.1', port: 0 }
  const server = await ProtocolServer.listen<Walker>({
    protocol,
    dispatcher: PacketDispatcher.of<Walker>().add<Game>(game),
    ...(transport === 'udp' ? { udp: listen } : { tcp: listen }),
  })
  cleanups.push((): Promise<void> => server.close())

  let port = (server.tcp ?? server.udp)?.port ?? 0
  if (transport === 'udp') {
    const proxy = await TestProxy.udp(port, { loss: 0.2, jitter: 20 })
    cleanups.push((): void => {
      proxy.close()
    })
    port = proxy.port
  }

  const client = ProtocolClient.connect(
    `${transport}://127.0.0.1:${String(port)}`,
    { protocol: build('client') },
  )
  cleanups.push((): void => {
    client.close()
  })
  await client.ready
  world.start(10)
  cleanups.push((): void => {
    world.stop()
  })
  await until((): boolean => client.entities.size === 1)

  const [walker] = client.entities.all<Walker>(Walker)
  if (walker === undefined) throw new Error('Player is missing')

  return { world, game, client, walker }
}

for (const transport of ['tcp', 'udp']) {
  test(`predicts a player over ${transport} without ever stepping back`, async () => {
    const { game, client, walker } = await play(transport)
    const own = EntityPredictor.of<Walker, Step, 'x'>(client, {
      entity: walker,
      step,
      fields: ['x'],
    })
    for (let count = 1; count <= 60; count++) {
      const before = own.entity.x
      own.send(Step.of({ turn: own.next, distance: 2 }))
      expect(own.entity.x).toBe(Math.min(wall, before + 2))
      await pause(5)
      expect(own.entity.x).toBe(Math.min(wall, count * 2))
      expect(own.draw().x).toBeCloseTo(own.entity.x)
    }

    await until((): boolean => own.waiting === 0)
    expect(own.entity.toJSON()).toEqual(walker.toJSON())
    expect(walker.x).toBe(game.player.x)

    game.player.x = 50
    await until((): boolean => own.entity.x === 50)
    expect(own.draw().x).toBeGreaterThan(50)
    await pause(200)
    expect(own.draw().x).toBeCloseTo(50, 0)
    expect((): void => {
      own.send(Step.of({ turn: 1, distance: 1 }))
    }).toThrow('Turn is out of order')
  })
}

test('draws others evenly and lets the server look back at the same spot', async () => {
  const { world, game, client, walker } = await play('tcp')
  const smoother = EntitySmoother.of<Walker, 'x'>(client.entities, Walker, {
    fields: ['x'],
  })
  const history = WorldHistory.of<Walker, 'x'>(world, Walker, { fields: ['x'] })
  world.onTick((): void => {
    game.player.x += 1
  })
  await pause(300)

  let last = 0
  for (let picture = 0; picture < 40; picture++) {
    smoother.update()
    const { x } = smoother.of(walker)
    expect(x).toBeGreaterThanOrEqual(last)
    expect(x).toBeLessThanOrEqual(walker.x)
    expect(Math.abs(history.at(game.player, smoother.time).x - x)).toBeLessThan(
      0.2,
    )
    last = x
    await pause(4)
  }

  expect(history.at(game.player, 0).x).toBeGreaterThan(game.player.x - 60)

  world.stop()
  await pause(100)
  smoother.update()
  expect(smoother.time).toBe(client.entities.time)
})

test('keeps drawing after moving to a younger world', async () => {
  const { client, game, world } = await play('tcp')
  const smoother = EntitySmoother.of<Walker, 'x'>(client.entities, Walker, {
    fields: ['x'],
  })
  world.onTick((): void => {
    game.player.x += 1
  })
  await pause(400)
  smoother.update()

  world.stop()
  const { session } = game
  const other = SyncWorld.of(build('server'))
  const next = other.add<Walker>(new Walker({ x: 5, hits: 0 }))
  if (session === null) throw new Error('Session is missing')

  other.watch(session)
  other.onTick((): void => {
    next.x += 1
  })
  other.start(10)
  cleanups.push((): void => {
    other.stop()
  })
  await pause(120)
  smoother.update()

  const [copy] = client.entities.all<Walker>(Walker)
  if (copy === undefined) throw new Error('Player is missing')

  expect(smoother.time).toBeLessThan(200)
  expect(smoother.of(copy).x).toBeGreaterThan(5)
})

test('holds on to little while nothing is drawn', async () => {
  const grown = spyOn(Float64Array.prototype, 'set')
  cleanups.push((): void => {
    grown.mockRestore()
  })
  const { client, game, world } = await play('tcp')
  const smoother = EntitySmoother.of<Walker, 'x'>(client.entities, Walker, {
    fields: ['x'],
    delay: 20,
  })
  cleanups.push((): void => {
    smoother.stop()
  })
  world.onTick((): void => {
    game.player.x += 1
  })
  await pause(1500)
  expect(grown.mock.calls.length).toBeLessThanOrEqual(8)
})

test('eases a wrong guess on any clock', async () => {
  const { client, game, walker } = await play('tcp')
  const own = EntityPredictor.of<Walker, Step, 'x'>(client, {
    entity: walker,
    step,
    fields: ['x'],
    ease: 1000,
  })
  own.draw(Date.now())
  game.player.x = 50
  await until((): boolean => own.entity.x === 50)
  expect(own.draw(Date.now()).x).toBeLessThan(40)
})

test('refuses a full turn without a size', () => {
  const world = SyncWorld.of(build('server'))
  expect((): void => {
    WorldHistory.of<Walker, 'x'>(world, Walker, {
      fields: ['x'],
      circles: { x: Infinity },
    })
  }).toThrow('Circle is invalid')
})
