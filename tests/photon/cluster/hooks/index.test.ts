import { afterAll, afterEach, describe, expect, test } from 'bun:test'

import { Cluster } from '@netifyjs/netify'

import {
  AuthenticateRequest,
  AuthenticateResponse,
  JoinGameRequest,
  JoinGameResponse,
  RaiseEventRequest,
  RoomOptions,
  ServerRole,
  SetPropertiesRequest,
  SetPropertiesResponse,
  WebFlag,
} from '../../../../src/photon/balancing/index.ts'
import {
  PhotonHashtable,
  PhotonValue,
} from '../../../../src/photon/binary/index.ts'
import type { PhotonClient } from '../../../../src/photon/client/bot/index.ts'
import { ClientConnection } from '../../../../src/photon/client/connection/index.ts'
import { ServerEndpoint } from '../../../../src/photon/client/endpoint/index.ts'
import type { ClientOptions } from '../../../../src/photon/client/options/index.ts'
import { DisconnectReason } from '../../../../src/photon/enet/closure/index.ts'
import { Campus } from '../../../fixtures/campus/index.ts'
import { Census } from '../../../fixtures/census/index.ts'
import { Harbour } from '../../../fixtures/harbour/index.ts'
import {
  Webhook,
  type WebhookCall,
  type WebhookReply,
} from '../../../fixtures/webhook/index.ts'

/**
 * One hook as a test reads it
 */
type Hook = {
  /**
   * Shard the hook came from
   */
  readonly shard: number

  /**
   * The Type field
   */
  readonly type: string

  /**
   * The ActorNr field, or null
   */
  readonly actor: number | null
}

/**
 * Rooms the web service was asked to keep, by name
 */
const saved = new Map<string, unknown>()

const service = await Webhook.open((call: WebhookCall): WebhookReply => {
  const body = JSON.parse(call.body) as Record<string, unknown>
  const room = String(body['GameId'])
  if (body['Type'] === 'Save') saved.set(room, body['State'])

  return {
    body: JSON.stringify(
      body['Type'] === 'Load'
        ? { ResultCode: 0, State: saved.get(room) ?? null }
        : { ResultCode: 0 },
    ),
  }
})

const script = `${import.meta.dir}/../../../fixtures/district/index.ts`
const shared = new Census(Harbour.row(60), Harbour.row(3), 3)
const apart = new Census(Harbour.row(60), Harbour.row(3), 3)

/**
 * Starts three workers that post their hooks to the web service
 * @param census ports of the deployment
 * @param extra what sets the deployment apart
 */
const boot = (census: Census, extra: Record<string, string>): Cluster =>
  new Cluster({
    /**
     * A whole Photon deployment per worker
     */
    script,
    /**
     * Three processes
     */
    workers: 3,
    /**
     * Ports, the web service and the layout
     */
    env: {
      PORT: String(census.port),
      PROBE: String(census.probe),
      HOOKS: service.url,
      ...extra,
    },
  }).start()

const clusters = [
  boot(shared, { GATEWAY: '1', INACTIVITY: '4000' }),
  boot(apart, { LAYOUT: 'apart' }),
]
await Promise.all(
  clusters.map<Promise<void>>((cluster: Cluster): Promise<void> =>
    cluster.whenReady(),
  ),
)

/**
 * The hooks the web service got about one room
 * @param room name of the room
 */
const about = (room: string): Hook[] =>
  service.calls
    .filter((call: WebhookCall): boolean =>
      call.body.includes(`"GameId":"${room}"`),
    )
    .map<Hook>((call: WebhookCall): Hook => {
      const body = JSON.parse(call.body) as Record<string, unknown>
      const actor = body['ActorNr']

      return {
        shard: Number(new URL(call.uri, service.url).searchParams.get('shard')),
        type: String(body['Type']),
        actor: typeof actor === 'number' ? actor : null,
      }
    })

/**
 * The hooks about one room, once a number of them arrived
 * @param room name of the room
 * @param count how many to wait for
 */
const hooks = async (room: string, count: number): Promise<Hook[]> => {
  while (about(room).length < count) {
    await Bun.sleep(5)
  }

  await Bun.sleep(100)
  return about(room)
}

/**
 * Game Server sessions every shard took over from another
 * @param census the deployment
 */
const adopted = async (census: Census): Promise<number> => {
  let total = 0
  for (const report of await census.reports()) {
    total += report.adopted
  }

  return total
}

/**
 * A client in a room with the seat it got
 */
type Stray = {
  /**
   * Its connection to a Game Server
   */
  readonly connection: ClientConnection

  /**
   * Its actor number
   */
  readonly actor: number
}

/**
 * Joins a room through the Game Server port of one shard
 * @param room name of the room
 * @param userId who's playing
 * @param shard whose Game Server to dial
 * @param options transport and its limits
 */
const stray = async (
  room: string,
  userId: string,
  shard: number,
  options: ClientOptions,
): Promise<Stray> => {
  const token = (await shared.client(userId)).token
  if (token === null) throw new Error('Token is missing')

  const connection = await ClientConnection.open(
    ServerEndpoint.of('127.0.0.1', shared.listener(40, shard)),
    ServerRole.GAME,
    options,
    Census.INIT,
  )
  await connection.ask<AuthenticateResponse>(
    AuthenticateRequest.token(token),
    AuthenticateResponse,
  )
  const joined = await connection.ask<JoinGameResponse>(
    JoinGameRequest.game(room, RoomOptions.of(null)),
    JoinGameResponse,
  )

  return { connection, actor: joined.entry?.actorNumber ?? 0 }
}

/**
 * Type and Reason of the Leave hook about one actor, once it arrived
 * @param room name of the room
 * @param actor the actor's number
 */
const parted = async (room: string, actor: number): Promise<string> => {
  for (;;) {
    for (const call of service.calls) {
      const body = JSON.parse(call.body) as Record<string, unknown>
      const wanted =
        body['GameId'] === room &&
        body['ActorNr'] === actor &&
        typeof body['Reason'] === 'string'
      if (wanted) return `${String(body['Type'])} ${String(body['Reason'])}`
    }

    await Bun.sleep(10)
  }
}

afterEach(async (): Promise<void> => {
  await shared.leave()
  await apart.leave()
})

afterAll(async (): Promise<void> => {
  await Promise.all(
    clusters.map<Promise<void>>((cluster: Cluster): Promise<void> =>
      cluster.stop(),
    ),
  )
  await service.stop()
})

describe('Photon WebHooks on several shards', (): void => {
  test.each<[string, Census, boolean]>([
    ['behind shared ports with a Gateway', shared, true],
    ['on ports of their own', apart, false],
  ])(
    'post every hook once from the shard that owns the room, %s',
    async (label: string, census: Census, moving: boolean): Promise<void> => {
      const room = `saga ${label}`
      const before = await adopted(census)
      const host = await census.client('host', { transport: 'udp' })
      await host.createRoom(
        room,
        RoomOptions.flagged(PhotonHashtable.of(), 0, 60_000),
      )

      const players: PhotonClient[] = []
      for (
        let index = 0;
        index < 3 || (moving && (await adopted(census)) === before);
        index++
      ) {
        const player = await census.client(`player ${String(index)}`, {
          transport: index % 2 === 0 ? 'tcp' : 'webSocket',
        })
        await player.joinRoom(room)
        players.push(player)
      }

      const home = await census.home(room)
      host.send(
        RaiseEventRequest.of(
          7,
          PhotonValue.string('move'),
          undefined,
          undefined,
          null,
          0,
          WebFlag.HTTP_FORWARD,
        ),
      )
      players[0]?.send(
        SetPropertiesRequest.room(
          PhotonHashtable.of().set(
            PhotonValue.string('map'),
            PhotonValue.string('dune'),
          ),
          null,
          WebFlag.HTTP_FORWARD,
        ),
      )
      await players[0]?.next<SetPropertiesResponse>(SetPropertiesResponse)
      await host.leaveRoom(true)
      for (const player of players) {
        await player.leaveRoom()
      }

      const crowd = players.length
      const first = await hooks(room, 2 * crowd + 5)
      const back = await host.rejoinRoom(room)
      const late = await players[0]?.joinRoom(room)
      const returned = await census.home(room)
      const all = await hooks(room, first.length + 2)
      const counts: Record<string, number> = {}
      for (const hook of all) {
        counts[hook.type] = (counts[hook.type] ?? 0) + 1
      }

      expect<unknown>([
        first.length,
        counts,
        [
          ...new Set<number>(
            first.map<number>((hook: Hook): number => hook.shard),
          ),
        ],
        all.slice(first.length),
      ]).toEqual([
        2 * crowd + 5,
        {
          Create: 1,
          Join: crowd + 1,
          Event: 1,
          Game: 1,
          LeaveRequest: crowd + 1,
          Save: 1,
          Load: 1,
        },
        [home?.shard],
        [
          { shard: returned?.shard, type: 'Load', actor: 0 },
          { shard: returned?.shard, type: 'Join', actor: crowd + 2 },
        ],
      ])
      expect<unknown>([
        back.actorNumber,
        late?.actorNumber,
        late?.gameProperties?.get(PhotonValue.string('map'))?.text(),
        !moving || returned?.shard === home?.shard,
      ]).toEqual([1, crowd + 2, 'dune', true])
    },
    30_000,
  )

  test('name the way a client on another shard went away', async (): Promise<void> => {
    const room = 'saga of the lost'
    const host = await shared.client('host', { transport: 'udp' })
    await host.createRoom(
      room,
      RoomOptions.flagged(PhotonHashtable.of(), 0, 60_000),
    )

    const home = (await shared.home(room))?.shard ?? 0
    const front = (home + 1) % 3
    const before = await adopted(shared)
    const roomy: ClientOptions = {
      ...shared.options('udp'),
      udp: { ...Campus.QUICK, maxMessageSize: 2_000_000 },
    }
    const [silent, polite, zombie, greedy, orphan] = [
      await stray(room, 'silent', front, shared.options('udp')),
      await stray(room, 'polite', front, shared.options('udp')),
      await stray(room, 'zombie', front, shared.options('udp')),
      await stray(room, 'greedy', front, roomy),
      await stray(room, 'orphan', front, shared.options('udp')),
    ]
    const carried = (await adopted(shared)) - before

    let idler = await stray(room, 'idler 0', 0, shared.options('tcp'))
    for (let turn = 1; (await adopted(shared)) - before === carried; turn++) {
      await idler.connection.quit()
      idler = await stray(
        room,
        `idler ${String(turn)}`,
        0,
        shared.options('tcp'),
      )
    }

    await silent.connection.cut()
    await polite.connection.quit()
    await zombie.connection.quit(DisconnectReason.TIMEOUT)
    greedy.connection.send(
      RaiseEventRequest.of(1, PhotonValue.bytes(new Uint8Array(600_000))),
    )
    const told = [
      await parted(room, silent.actor),
      await parted(room, polite.actor),
      await parted(room, zombie.actor),
      await parted(room, greedy.actor),
      await parted(room, idler.actor),
    ]

    const worker = await shared.report(front)
    process.kill(worker?.pid ?? 0, 'SIGKILL')
    told.push(await parted(room, orphan.actor))
    await shared.back(front, worker?.pid)

    expect<unknown>([carried, told]).toEqual([
      5,
      [
        'TimeoutDisconnect 4',
        'ClientDisconnect 0',
        'ClientTimeoutDisconnect 1',
        'ManagedDisconnect 2',
        'TimeoutDisconnect 4',
        'ManagedDisconnect 2',
      ],
    ])
  }, 40_000)
})
