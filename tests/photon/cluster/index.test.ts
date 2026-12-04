import { afterAll, afterEach, describe, expect, test } from 'bun:test'

import { Cluster, ShardMap, WorkerGroup } from '@netifyjs/netify'

import {
  AuthenticateRequest,
  AuthenticateResponse,
  Credentials,
  CustomAuthentication,
  CustomAuthenticationType,
  CustomEvent,
  GameListEvent,
  GameListUpdateEvent,
  GetRegionsRequest,
  GetRegionsResponse,
  ServerRole,
} from '../../../src/photon/balancing/index.ts'
import { PhotonValue } from '../../../src/photon/binary/index.ts'
import type { PhotonClient } from '../../../src/photon/client/bot/index.ts'
import type { ClientOptions } from '../../../src/photon/client/options/index.ts'
import { ClientConnection } from '../../../src/photon/client/connection/index.ts'
import { ServerEndpoint } from '../../../src/photon/client/endpoint/index.ts'
import { Subprotocol } from '../../../src/photon/websocket/subprotocol/index.ts'
import { listed } from '../../fixtures/capital/index.ts'
import { Census } from '../../fixtures/census/index.ts'
import { Certificates } from '../../fixtures/certificate/index.ts'
import { Harbour } from '../../fixtures/harbour/index.ts'

const script = `${import.meta.dir}/../../fixtures/district/index.ts`
const shards = new ShardMap({
  /**
   * One slot per worker
   */
  count: 3,
})
const first = Harbour.row(186)
const census = new Census(first, first + 180, 3)
const threaded = new Census(first + 120, first + 183, 3)
const certificate = await Certificates.selfSigned()

const cluster = new Cluster({
  /**
   * A whole Photon deployment per worker
   */
  script,
  /**
   * Three processes behind one set of ports
   */
  workers: 3,
  /**
   * Shared ports, a certificate, a Gateway and logins checked on a thread
   */
  env: {
    PORT: String(census.port),
    PROBE: String(census.probe),
    TLS_KEY: certificate.key,
    TLS_CERT: certificate.cert,
    GATEWAY: '1',
    POOL: '1',
    TTL: '300',
  },
}).start()
await cluster.whenReady()

const group = new WorkerGroup({
  /**
   * A whole Photon deployment per thread
   */
  script,
  /**
   * Three threads behind one set of ports
   */
  workers: 3,
  /**
   * Shared ports and nothing else
   */
  env: { PORT: String(threaded.port), PROBE: String(threaded.probe) },
}).start()
await Promise.all([threaded.back(0), threaded.back(1), threaded.back(2)])

/**
 * A GpBinary 1.6 client over WebSocket
 */
const OLD: Partial<ClientOptions> = {
  transport: 'webSocket',
  protocol: Subprotocol.GP_BINARY_V16,
}

/**
 * A JSON client over WebSocket
 */
const TEXT: Partial<ClientOptions> = {
  transport: 'webSocket',
  protocol: Subprotocol.JSON,
}

/**
 * The shard the test application's lobbies live on
 */
const capital = shards.shardOf('app')

/**
 * A room name that lives on another shard than the lobbies
 * @param prefix how the name starts
 */
const outlying = (prefix: string): string => {
  for (let index = 0; ; index++) {
    const name = `${prefix} ${String(index)}`
    if (shards.shardOf(name) !== capital) return name
  }
}

/**
 * What a custom event carries, as text
 * @param client who's waiting for it
 */
const heard = async (client: PhotonClient): Promise<string | null> =>
  (await client.next<CustomEvent>(CustomEvent)).data?.text() ?? null

/**
 * Fills a room with players from more than one worker
 * @param people where the players come from
 * @param room name of the room
 * @param extra transport the players pick, TCP by default
 */
const crowd = async (
  people: Census,
  room: string,
  extra: Partial<ClientOptions> = {},
): Promise<PhotonClient[]> => {
  const before = (await people.home(room))?.adopted ?? 0
  const host = await people.client('host', extra)
  await host.createRoom(room)

  const players = [host]
  for (let index = 0; index < 20; index++) {
    const moved = ((await people.home(room))?.adopted ?? 0) - before
    if (moved > 0 && moved < players.length) break

    const player = await people.client(`player ${String(index)}`, extra)
    await player.joinRoom(room)
    players.push(player)
  }

  return players
}

/**
 * Has every player raise one event and lists what the others heard
 * @param players everyone in the room
 */
const chatter = async (players: readonly PhotonClient[]): Promise<boolean> => {
  let clean = true
  for (const [index, speaker] of players.entries()) {
    speaker.raise(index + 1, PhotonValue.string(`from ${String(index)}`))

    for (const listener of players) {
      if (listener === speaker) continue
      clean &&= (await heard(listener)) === `from ${String(index)}`
    }
  }

  return clean
}

/**
 * Names of the rooms a fresh client finds in the lobby
 * @param userId who's looking
 */
const lobby = async (userId: string): Promise<string[]> => {
  const watcher = await census.client(userId)
  await watcher.joinLobby()
  const list = await watcher.next<GameListEvent>(GameListEvent)
  await watcher.disconnect()

  return [...list.games.entries()].map<string>(
    ([name]: readonly [PhotonValue, PhotonValue]): string => name.text() ?? '',
  )
}

afterEach(async (): Promise<void> => {
  await Promise.all([census.leave(), threaded.leave()])
})

afterAll(async (): Promise<void> => {
  await Promise.all([cluster.stop(), group.stop()])
})

describe('Photon behind shared ports', (): void => {
  test('matches players on different workers into one room over TCP and UDP', async (): Promise<void> => {
    const players = await crowd(census, 'duel')
    const home = await census.home('duel')
    const beamed = await census.client(
      'beamed',
      { transport: 'udp' },
      ((home?.shard ?? 0) + 1) % 3,
    )
    await beamed.joinRandomRoom()

    expect<unknown[]>([
      (home?.adopted ?? 0) > 0,
      beamed.room,
      beamed.address,
      await chatter([...players, beamed]),
    ]).toEqual([
      true,
      'duel',
      `127.0.0.1:${String(census.listener(40, home?.shard ?? 0))}`,
      true,
    ])
  }, 20_000)

  test('matches players on different workers into one room over secure WebSocket', async (): Promise<void> => {
    const players = await crowd(census, 'sealed', {
      transport: 'secureWebSocket',
    })
    const home = await census.home('sealed')

    expect<unknown[]>([
      (home?.adopted ?? 0) > 0,
      players.every((player: PhotonClient): boolean => player.secure),
      players[0]?.address,
      await chatter(players),
    ]).toEqual([
      true,
      true,
      `wss://127.0.0.1:${String(census.port + 100)}`,
      true,
    ])
  }, 20_000)

  test('hands every player of a mixed room each broadcast once and in order through the Gateway', async (): Promise<void> => {
    const players = await crowd(census, 'mixed')
    const before = (await census.home('mixed'))?.published ?? 0
    const [speaker, ...framed] = players
    const others = [
      await census.client('old', OLD),
      await census.client('json', TEXT),
      await census.client('sealed', { transport: 'udp', once: true }),
      await census.client('ciphered', { once: true }),
    ]
    for (const other of others) {
      await other.joinRoom('mixed')
    }

    const codes = Array.from<unknown, number>(
      { length: 30 },
      (_: unknown, index: number): number => index + 1,
    )
    for (const code of [...codes, 99]) {
      speaker?.raise(code, PhotonValue.int(code))
    }

    const received: number[][] = []
    for (const listener of [...framed, ...others]) {
      const got: number[] = []
      while (got.at(-1) !== 99) {
        got.push((await listener.next<CustomEvent>(CustomEvent)).code)
      }

      received.push(got)
    }

    expect<unknown[]>([
      received.every(
        (got: number[]): boolean => got.join() === [...codes, 99].join(),
      ),
      ((await census.home('mixed'))?.published ?? 0) > before,
    ]).toEqual([true, true])
  }, 20_000)

  test('keeps the lobbies of an application on one worker and lists the rooms of all', async (): Promise<void> => {
    const watcher = await census.client('watcher')
    await watcher.joinLobby()
    await watcher.next<GameListEvent>(GameListEvent)

    const names = ['north', 'south', 'east', 'west', 'up', 'down']
    for (const name of names) {
      await (await census.client(`host of ${name}`)).createRoom(name)
    }

    const seen = new Set<string>()
    while (seen.size < names.length) {
      const update =
        await watcher.next<GameListUpdateEvent>(GameListUpdateEvent)
      for (const name of names) {
        if (listed(update, name) !== null) seen.add(name)
      }
    }

    const reports = await census.reports()

    expect<unknown[]>([
      [...seen].sort(),
      reports.filter(
        (report: (typeof reports)[number]): boolean => report.rooms.length > 0,
      ).length > 1,
      reports
        .filter(
          (report: (typeof reports)[number]): boolean => report.lobbied > 0,
        )
        .map<number>(
          (report: (typeof reports)[number]): number => report.shard,
        ),
    ]).toEqual([[...names].sort(), true, [capital]])
  }, 20_000)

  test('checks a slow login on a worker thread and answers what follows after it', async (): Promise<void> => {
    const name = await ClientConnection.open(
      ServerEndpoint.of('127.0.0.1', census.port),
      ServerRole.NAME,
      census.options('tcp'),
      Census.INIT,
    )
    await name.encrypt()

    const sent = performance.now()
    name.send(
      AuthenticateRequest.full(
        Credentials.of(
          'app',
          '1.0',
          'eu',
          'someone',
          CustomAuthentication.of(
            CustomAuthenticationType.CUSTOM,
            'password=right',
          ),
        ),
      ),
      true,
    )
    name.send(GetRegionsRequest.of('app'))

    const login = name.next<AuthenticateResponse>(AuthenticateResponse)
    const regions = name.next<GetRegionsResponse>(GetRegionsResponse)
    const first = await Promise.race([
      login.then((): string => 'login'),
      regions.then((): string => 'regions'),
    ])
    const answer = await regions
    const waited = performance.now() - sent
    await name.quit()

    expect<unknown[]>([
      first,
      (await login).grant?.userId,
      answer.regions,
      waited >= 140,
    ]).toEqual(['login', 'carol', ['eu'], true])
  }, 20_000)

  test('drops the players of a killed Game Server worker and lets their room be made again', async (): Promise<void> => {
    const room = outlying('doomed')
    const host = await census.client('host')
    const guest = await census.client('guest')
    await host.createRoom(room)
    await guest.joinRoom(room)

    const home = await census.home(room)
    if (home === null) throw new Error('Room is missing')

    process.kill(home.pid, 'SIGKILL')
    await Promise.all([host.dropped(), guest.dropped()])
    await census.back(home.shard, home.pid)

    let listing = await lobby('watcher')
    while (listing.includes(room)) {
      await Bun.sleep(50)
      listing = await lobby('watcher')
    }

    const again = await census.client('again')
    const other = await census.client('other')
    await again.createRoom(room)
    await other.joinRoom(room)

    expect<unknown[]>([
      home.shard === capital,
      (await census.home(room))?.shard,
      await chatter([again, other]),
    ]).toEqual([false, home.shard, true])
  }, 30_000)

  test('brings the lobby list back after the worker with the Master state is killed', async (): Promise<void> => {
    const room = outlying('keeper')
    const host = await census.client(
      'host',
      { transport: 'udp' },
      shards.shardOf(room),
    )
    await host.createRoom(room)
    const home = await census.home(room)
    const master = await census.report(capital)
    if (home === null || master === null) throw new Error('Shard is missing')

    process.kill(master.pid, 'SIGKILL')
    await census.back(capital, master.pid)

    let listing: string[] = []
    while (!listing.includes(room)) {
      await Bun.sleep(50)
      listing = await lobby('watcher').catch((): string[] => [])
    }

    const guest = await census.client('guest')
    await guest.joinRoom(room)
    const fresh = await census.client('fresh')
    await fresh.createRoom('fresh room')

    expect<unknown[]>([
      (await census.home(room))?.pid === home.pid,
      guest.room,
      fresh.room,
    ]).toEqual([true, room, 'fresh room'])
  }, 30_000)

  test('takes new players after a graceful reload of every worker', async (): Promise<void> => {
    const before = (await census.reports()).map<number>(
      (report: Awaited<ReturnType<typeof census.reports>>[number]): number =>
        report.pid,
    )
    const staying = await census.client('staying')
    await staying.createRoom('old room')

    await cluster.reload('stop-first')
    await staying.dropped()

    const after = await census.reports()
    const players = await crowd(census, 'new room')

    expect<unknown[]>([
      after.length,
      after.some((report: (typeof after)[number]): boolean =>
        before.includes(report.pid),
      ),
      await chatter(players),
    ]).toEqual([3, false, true])
  }, 60_000)

  test('matches players on different worker threads into one room', async (): Promise<void> => {
    const players = await crowd(threaded, 'duel')
    const home = await threaded.home('duel')
    const beamed = await threaded.client('beamed', { transport: 'udp' })
    await beamed.joinRandomRoom()

    expect<unknown[]>([
      (home?.adopted ?? 0) > 0,
      beamed.room,
      await chatter([...players, beamed]),
    ]).toEqual([true, 'duel', true])
  }, 20_000)
})
