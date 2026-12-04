import { afterAll, describe, expect, test } from 'bun:test'

import {
  Cluster,
  ServerBootstrap,
  type Channel,
  type ServerChannel,
} from '@netifyjs/netify'

import { PacketDispatcher } from '../../../../src/index.ts'
import {
  AdminMessage,
  type CounterStore,
  LoginAccepted,
  LoginRequest,
  MemoryCounterStore,
  Offender,
  PrivateMessageRequest,
  RawReply,
  RawRequest,
  SmartFoxPro,
  type SmartFoxProCodec,
  type User,
  Zones,
} from '../../../../src/smartfox/pro/index.ts'
import { CounterService } from '../../../fixtures/counting/index.ts'
import { Harbour } from '../../../fixtures/harbour/index.ts'
import { Player } from '../../../fixtures/player/index.ts'
import { FlakyCounters, Notes } from '../../../fixtures/tally/index.ts'

const service = CounterService.start()
const ports = [Harbour.free(), Harbour.free()]
const clusters = ports.map((port: number): Cluster =>
  new Cluster({
    /**
     * A Pro server that counts swearing in the service
     */
    script: `${import.meta.dir}/../../../fixtures/warden/index.ts`,
    /**
     * All on one port
     */
    workers: 3,
    /**
     * Where they listen and where they count
     */
    env: { PORT: String(port), STORE: service.url },
  }).start(),
)
await Promise.all(
  clusters.map((cluster: Cluster): Promise<void> => cluster.whenReady()),
)

/**
 * Someone logged in, with the id they were given
 */
type Entrant = {
  /**
   * Their client
   */
  readonly player: Player

  /**
   * Their user id
   */
  readonly id: number
}

/**
 * Starts a server whose game zone counts swearing in a store
 * @param counters where warnings and kicks are counted
 * @param logger hears about a store that fails
 */
const host = async (
  counters: CounterStore,
  logger: Notes,
): Promise<ServerChannel> => {
  const protocol = SmartFoxPro.server()
  const zones = Zones.of(protocol, {
    game: {
      kickDelay: 10,
      filter: {
        words: ['darn'],
        mode: 'remove',
        punish: true,
        warnings: 2,
        banAfter: 1,
      },
      counters,
      logger,
    },
  })
  const dispatcher = zones.serve(PacketDispatcher.of<User>())

  return new ServerBootstrap()
    .childHandler((channel: Channel): void => {
      channel.pipeline
        .addLast<SmartFoxProCodec>('smartfox', protocol.codec())
        .addLast<PacketDispatcher<User>>('zone', dispatcher)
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
}

/**
 * Logs in, trying again while the server still holds the name
 * @param at where the server listens
 * @param name who to log in as
 */
const enter = async (at: number, name: string): Promise<Entrant> => {
  for (;;) {
    const player = await Player.connect(at).catch((): null => null)
    player?.send(LoginRequest.of('game', name))
    const login =
      player === null
        ? null
        : await Promise.race([
            player.next<LoginAccepted>(LoginAccepted),
            Bun.sleep(250).then((): null => null),
          ])
    if (player !== null && login !== null) return { player, id: login.id }

    await player?.quit()
  }
}

/**
 * Says a listed word and gives what the server answers
 * @param entrant who's swearing
 */
const swear = async (entrant: Entrant): Promise<string> => {
  entrant.player.send(PrivateMessageRequest.of(-1, entrant.id, 'darn'))

  return (await entrant.player.next<AdminMessage>(AdminMessage)).text
}

/**
 * The shard a player's zone runs on and the one their client reached
 * @param player who's asking
 */
const where = async (player: Player): Promise<string[]> => {
  player.send(RawRequest.of('probe', 'where', -1, []))

  return (await player.next<RawReply>(RawReply)).values.slice(1)
}

afterAll(async (): Promise<void> => {
  await Promise.all(
    clusters.map((cluster: Cluster): Promise<void> => cluster.stop()),
  )
  await service.stop()
})

describe('MemoryCounterStore', (): void => {
  test('counts hits until the window ends or the count is cleared', async (): Promise<void> => {
    const store = new MemoryCounterStore()
    const key = Offender.named('a:b', 'Ann Lee').counter('swearing:warnings')

    const counted = [
      await store.hit(key, 1000, 0),
      await store.hit(key, 1000, 999),
      await store.hit(key, 1000, 1000),
    ]
    await store.clear(key)

    expect<unknown[]>([key, counted, await store.hit(key, 1000, 1001)]).toEqual(
      ['a%3Ab:name:Ann%20Lee:swearing:warnings', [1, 2, 1], 1],
    )
  })
})

describe('SmartFoxServer Pro with a counter store', (): void => {
  test('carries warnings and kicks over a reconnect and onto a second server, then counts in memory once the store breaks', async (): Promise<void> => {
    const counters = new FlakyCounters()
    const notes = new Notes()
    const first = await host(counters, notes)
    const second = await host(counters, notes)

    const heard: string[] = []
    let ann = await enter(first.port, 'ann')
    heard.push(await swear(ann), await swear(ann))
    await ann.player.quit()

    ann = await enter(second.port, 'Ann')
    heard.push(await swear(ann))
    await ann.player.gone

    ann = await enter(first.port, 'ann')
    heard.push(await swear(ann), await swear(ann), await swear(ann))
    await ann.player.gone

    expect<unknown[]>([heard, notes.warnings]).toEqual([
      [
        'Swearing warning',
        'Swearing warning',
        'Kicked for swearing',
        'Swearing warning',
        'Swearing warning',
        'Banned for swearing',
      ],
      [],
    ])

    counters.broken = true
    const bob = await enter(second.port, 'bob')
    expect<unknown[]>([await swear(bob), notes.warnings]).toEqual([
      'Swearing warning',
      ['Counter store failed: Store is unreachable'],
    ])

    await bob.player.quit()
    await Promise.all([first.close(), second.close()])
  })

  test('holds one count for a player who comes back through another worker and then another cluster', async (): Promise<void> => {
    const [here = 0, there = 0] = ports
    const name = `ann${String(Date.now())}`

    const ann = await enter(here, name)
    const [, front] = await where(ann.player)
    const heard = [await swear(ann)]
    await ann.player.quit()

    let back = await enter(here, name)
    let place = await where(back.player)
    for (let tries = 0; tries < 200 && place[1] === front; tries++) {
      await back.player.quit()
      back = await enter(here, name)
      place = await where(back.player)
    }

    heard.push(await swear(back))
    await back.player.quit()

    const last = await enter(there, name)
    heard.push(await swear(last))
    await last.player.gone

    expect<unknown[]>([heard, place[0], place[1] === front]).toEqual([
      ['Swearing warning', 'Swearing warning', 'Banned for swearing'],
      '1',
      false,
    ])
  })
})
