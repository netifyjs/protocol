import { afterAll, afterEach, describe, expect, test } from 'bun:test'

import { Cluster, ShardMap } from '@netifyjs/netify'

import { CustomEvent } from '../../../../src/photon/balancing/index.ts'
import { PhotonValue } from '../../../../src/photon/binary/index.ts'
import type { PhotonClient } from '../../../../src/photon/client/bot/index.ts'
import { Census } from '../../../fixtures/census/index.ts'
import { Harbour } from '../../../fixtures/harbour/index.ts'

const script = `${import.meta.dir}/../../../fixtures/district/index.ts`
const first = Harbour.row(68)
const census = new Census(first, first + 60, 4)
const peers = [first + 64, first + 65, first + 66, first + 67]
const shards = new ShardMap({
  /**
   * One slot per worker of both machines
   */
  count: 4,
})

/**
 * Starts one machine of two workers that reach the other over loopback TCP
 * @param first the machine's first shard
 */
const boot = (first: number): Cluster =>
  new Cluster({
    /**
     * A whole Photon deployment per worker
     */
    script,
    /**
     * Two processes per machine
     */
    workers: 2,
    /**
     * One address for both machines, a Gateway and the secret they share
     */
    env: {
      PORT: String(census.port),
      PROBE: String(census.probe),
      PEERS: JSON.stringify(peers),
      SHARD: String(first),
      SECRET: 'between machines',
      GATEWAY: '1',
    },
  }).start()

const machines = [boot(0), boot(2)]
await Promise.all(
  machines.map<Promise<void>>((machine: Cluster): Promise<void> =>
    machine.whenReady(),
  ),
)

/**
 * A room name that lives on one machine
 * @param first the machine's first shard
 */
const housed = (first: number): string => {
  for (let index = 0; ; index++) {
    const name = `room ${String(index)}`
    if (Math.floor(shards.shardOf(name) / 2) === first / 2) return name
  }
}

/**
 * Game Server sessions the workers of one machine handed to other shards
 * @param first the machine's first shard
 */
const moved = async (first: number): Promise<number> =>
  ((await census.report(first))?.moved ?? 0) +
  ((await census.report(first + 1))?.moved ?? 0)

/**
 * What a custom event carries, as text
 * @param client who's waiting for it
 */
const heard = async (client: PhotonClient): Promise<string | null> =>
  (await client.next<CustomEvent>(CustomEvent)).data?.text() ?? null

/**
 * Has every player raise one event and checks each of the others heard it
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

afterEach(async (): Promise<void> => {
  await census.leave()
})

afterAll(async (): Promise<void> => {
  await Promise.all(
    machines.map<Promise<void>>((machine: Cluster): Promise<void> =>
      machine.stop(),
    ),
  )
})

describe('Photon on two machines behind one address with a Gateway', (): void => {
  test.each<[string, number]>([
    ['first', 0],
    ['second', 2],
  ])(
    'players connected to the other machine trade events in a room on the %s',
    async (_: string, first: number): Promise<void> => {
      const room = housed(first)
      const away = 2 - first
      const before = await moved(away)
      const host = await census.client('host', { transport: 'udp' }, away)
      await host.createRoom(room)

      const players = [host]
      for (
        let index = 0;
        index < 3 || (await moved(away)) === before;
        index++
      ) {
        const player = await census.client(`player ${String(index)}`, {
          transport: index % 2 === 0 ? 'tcp' : 'webSocket',
        })
        await player.joinRoom(room)
        players.push(player)
      }

      const home = await census.home(room)
      const traded = await chatter(players)
      const published = (await census.home(room))?.published ?? 0

      expect<unknown[]>([
        Math.floor((home?.shard ?? -1) / 2) === first / 2,
        host.address,
        traded,
        published > (home?.published ?? 0),
      ]).toEqual([
        true,
        `127.0.0.1:${String(census.listener(40, home?.shard ?? 0))}`,
        true,
        true,
      ])
    },
    20_000,
  )
})
