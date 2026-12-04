import { afterAll, afterEach, describe, expect, test } from 'bun:test'

import { Cluster, ShardMap } from '@netifyjs/netify'

import {
  AuthenticateRequest,
  AuthenticateResponse,
  CustomEvent,
  GameListEvent,
  GameListUpdateEvent,
  GameProperty,
  JoinLobbyRequest,
  JoinLobbyResponse,
  ServerRole,
} from '../../../../src/photon/balancing/index.ts'
import { PhotonValue } from '../../../../src/photon/binary/index.ts'
import type { PhotonClient } from '../../../../src/photon/client/bot/index.ts'
import { ClientConnection } from '../../../../src/photon/client/connection/index.ts'
import type { ClientOptions } from '../../../../src/photon/client/options/index.ts'
import { ServerEndpoint } from '../../../../src/photon/client/endpoint/index.ts'
import { listed } from '../../../fixtures/capital/index.ts'
import { Census } from '../../../fixtures/census/index.ts'
import { Certificates } from '../../../fixtures/certificate/index.ts'
import { Harbour } from '../../../fixtures/harbour/index.ts'

const script = `${import.meta.dir}/../../../fixtures/district/index.ts`
const first = Harbour.row(188)
const census = new Census(first, first + 180, 2)
const far = new Census(first + 120, first + 182, 3)
const peers = [first + 185, first + 186, first + 187]
const certificate = await Certificates.selfSigned()

const cluster = new Cluster({
  /**
   * A whole Photon deployment per worker
   */
  script,
  /**
   * Two processes with their own ports each
   */
  workers: 2,
  /**
   * A port per shard for every listener and a certificate
   */
  env: {
    PORT: String(census.port),
    PROBE: String(census.probe),
    LAYOUT: 'apart',
    TLS_KEY: certificate.key,
    TLS_CERT: certificate.cert,
  },
}).start()
await cluster.whenReady()

/**
 * Starts one machine of a deployment that talks over loopback TCP
 * @param shard which machine
 */
const boot = (shard: number): Bun.Subprocess =>
  Bun.spawn({
    /**
     * One process per machine
     */
    cmd: [process.execPath, script],
    /**
     * The first machine names and matches, the others host the rooms
     */
    env: {
      ...Bun.env,
      PORT: String(far.port),
      PROBE: String(far.probe),
      LAYOUT: 'apart',
      PEERS: JSON.stringify(peers),
      SHARD: String(shard),
      SECRET: 'between machines',
      ROLES: shard === 0 ? 'name,master' : 'game',
      OWNER: '0',
      TTL: '400',
    },
    /**
     * Shows what the machine logs
     */
    stdio: ['ignore', 'inherit', 'inherit'],
  })
const machines = [boot(0), boot(1), boot(2)]
await Promise.all([far.back(0), far.back(1), far.back(2)])

/**
 * The shard the test application's lobbies live on
 */
const capital = new ShardMap({
  /**
   * One slot per worker
   */
  count: 2,
}).shardOf('app')

/**
 * What a custom event carries, as text
 * @param client who's waiting for it
 */
const heard = async (client: PhotonClient): Promise<string | null> =>
  (await client.next<CustomEvent>(CustomEvent)).data?.text() ?? null

/**
 * Makes a room on every Game Server address given
 * @param people where the hosts come from
 * @param addresses where the Game Servers listen
 * @param extra transport the hosts pick, TCP by default
 */
const settle = async (
  people: Census,
  addresses: readonly string[],
  extra: Partial<ClientOptions> = {},
): Promise<Map<string, PhotonClient>> => {
  const hosts = new Map<string, PhotonClient>()
  for (let index = 0; hosts.size < addresses.length; index++) {
    const host = await people.client(`host ${String(index)}`, extra)
    await host.createRoom(`room ${String(index)}`)

    const address = host.address ?? ''
    if (!addresses.includes(address)) throw new Error('Address is unknown')
    if (hosts.has(address)) await host.disconnect()
    else hosts.set(address, host)
  }

  return hosts
}

/**
 * Has a guest join each room and trade an event with its host
 * @param people where the guests come from
 * @param hosts the host of each room by Game Server address
 * @param shard whose Name Server the guests ask
 * @param extra transport the guests pick, TCP by default
 */
const visit = async (
  people: Census,
  hosts: ReadonlyMap<string, PhotonClient>,
  shard: number,
  extra: Partial<ClientOptions> = {},
): Promise<boolean> => {
  let clean = true
  for (const [address, host] of hosts) {
    const guest = await people.client(`guest of ${address}`, extra, shard)
    await guest.joinRoom(host.room ?? '')
    guest.raise(1, PhotonValue.string('knock'))
    host.raise(2, PhotonValue.string('come in'))

    clean &&=
      guest.address === address &&
      (await heard(host)) === 'knock' &&
      (await heard(guest)) === 'come in'
  }

  return clean
}

afterEach(async (): Promise<void> => {
  await Promise.all([census.leave(), far.leave()])
})

afterAll(async (): Promise<void> => {
  for (const machine of machines) machine.kill('SIGTERM')

  await Promise.all([
    cluster.stop(),
    ...machines.map<Promise<number>>(
      (machine: Bun.Subprocess): Promise<number> => machine.exited,
    ),
  ])
})

describe('Photon with a port per shard', (): void => {
  test('sends clients straight to the shard that owns their lobby and their room', async (): Promise<void> => {
    const addresses = [0, 1].map<string>(
      (shard: number): string =>
        `127.0.0.1:${String(census.listener(40, shard))}`,
    )
    const visitor = await census.client('visitor', {}, 1 - capital)
    const master = visitor.address

    const hosts = await settle(census, addresses)
    const traded = await visit(census, hosts, 1 - capital)
    const reports = await census.reports()

    expect<unknown[]>([
      master,
      [...hosts.keys()].sort(),
      traded,
      reports.map<number>(
        (report: (typeof reports)[number]): number => report.rooms.length,
      ),
      reports.map<number>(
        (report: (typeof reports)[number]): number =>
          report.moved + report.adopted + report.lobbied,
      ),
    ]).toEqual([
      `127.0.0.1:${String(census.listener(20, capital))}`,
      addresses,
      true,
      [1, 1],
      [0, 0],
    ])
  }, 20_000)

  test('sends secure WebSocket clients to the shard that owns their room', async (): Promise<void> => {
    const sealed: Partial<ClientOptions> = { transport: 'secureWebSocket' }
    const addresses = [0, 1].map<string>(
      (shard: number): string =>
        `wss://127.0.0.1:${String(census.listener(100, shard))}`,
    )
    const hosts = await settle(census, addresses, sealed)

    expect<unknown[]>([
      [...hosts.keys()].sort(),
      [...hosts.values()].every((host: PhotonClient): boolean => host.secure),
      await visit(census, hosts, 1 - capital, sealed),
    ]).toEqual([addresses, true, true])
  }, 20_000)

  test('moves a UDP client that logs in at the wrong shard to the Master that owns its application', async (): Promise<void> => {
    const known = await census.client('known')
    const token = known.token
    if (token === null) throw new Error('Token is missing')

    const stray = await ClientConnection.open(
      ServerEndpoint.of('127.0.0.1', census.listener(20, 1 - capital)),
      ServerRole.MASTER,
      census.options('udp'),
      Census.INIT,
    )
    await stray.encrypt()
    const login = await stray.ask<AuthenticateResponse>(
      AuthenticateRequest.token(token),
      AuthenticateResponse,
      true,
    )
    const lobby = await stray.ask<JoinLobbyResponse>(
      JoinLobbyRequest.of(),
      JoinLobbyResponse,
      true,
    )
    const list = await stray.next<GameListEvent>(GameListEvent)
    await stray.quit()

    expect<unknown[]>([
      login.returnCode,
      lobby.returnCode,
      list.games.size,
      (await census.report(capital))?.lobbied,
    ]).toEqual([0, 0, 0, 1])
  }, 20_000)

  test('runs the Name Server and the Master on one machine and Game Servers on two more', async (): Promise<void> => {
    const addresses = [1, 2].map<string>(
      (shard: number): string => `127.0.0.1:${String(far.listener(40, shard))}`,
    )
    const hosts = await settle(far, addresses)
    const reports = await far.reports()

    expect<unknown[]>([
      [...hosts.keys()].sort(),
      await visit(far, hosts, 0),
      reports.map<number>(
        (report: (typeof reports)[number]): number => report.rooms.length,
      ),
    ]).toEqual([addresses, true, [0, 1, 1]])
  }, 20_000)

  test('forgets the rooms of a killed Game Server machine after the context TTL and makes new ones elsewhere', async (): Promise<void> => {
    const watcher = await far.client('watcher')
    await watcher.joinLobby()
    await watcher.next<GameListEvent>(GameListEvent)

    const host = await far.client('host')
    await host.createRoom('doomed')
    const home = await far.home('doomed')
    if (home === null) throw new Error('Room is missing')

    let entry: ReturnType<typeof listed> = null
    while (entry === null) {
      entry = listed(
        await watcher.next<GameListUpdateEvent>(GameListUpdateEvent),
        'doomed',
      )
    }

    const appeared = entry[GameProperty.PLAYER_COUNT]

    const killed = performance.now()
    machines[home.shard]?.kill('SIGKILL')
    await host.dropped()
    while (entry?.[GameProperty.REMOVED] !== true) {
      entry = listed(
        await watcher.next<GameListUpdateEvent>(GameListUpdateEvent),
        'doomed',
      )
    }

    const forgotten = performance.now() - killed
    const survivor = `127.0.0.1:${String(far.listener(40, 3 - home.shard))}`
    const fresh: (string | null)[] = []
    for (const name of ['one', 'two', 'three']) {
      const next = await far.client(`host of ${name}`)
      await next.createRoom(name)
      fresh.push(next.address)
    }

    expect<unknown[]>([appeared, forgotten >= 350, fresh]).toEqual([
      1,
      true,
      [survivor, survivor, survivor],
    ])
  }, 30_000)
})
