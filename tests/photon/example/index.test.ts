import { afterEach, describe, expect, test } from 'bun:test'

import {
  CustomAuthentication,
  CustomAuthenticationType,
  CustomEvent,
  ErrorCode,
} from '../../../src/photon/balancing/index.ts'
import { PhotonValue } from '../../../src/photon/binary/index.ts'
import type { PhotonClient } from '../../../src/photon/client/bot/index.ts'
import { OperationFailure } from '../../../src/photon/client/failure/index.ts'
import type { ClientTransport } from '../../../src/photon/client/options/index.ts'
import { Showcase } from '../../fixtures/showcase/index.ts'

const cores = navigator.hardwareConcurrency

/**
 * Examples the current test started
 */
const open: Showcase[] = []

/**
 * An example that stops with the test
 * @param options how the example is started
 */
const showcase = async (
  ...options: Parameters<typeof Showcase.open>
): Promise<Showcase> => {
  const opened = await Showcase.open(...options)
  open.push(opened)

  return opened
}

/**
 * A custom login with a password
 * @param password what the player types
 */
const login = (password: string): CustomAuthentication =>
  CustomAuthentication.of(
    CustomAuthenticationType.CUSTOM,
    `password=${password}`,
  )

/**
 * What a custom event carries, as text
 * @param client who's waiting for it
 */
const heard = async (client: PhotonClient): Promise<string | null> =>
  (await client.next<CustomEvent>(CustomEvent)).data?.text() ?? null

/**
 * Walks a member and a guest from two workers through a lobby and one room
 * @param example where they play
 * @param transport how they reach every server
 * @param room name of the room
 * @param far the worker the guest logs in at
 */
const play = async (
  example: Showcase,
  transport: ClientTransport,
  room: string,
  far: number,
): Promise<unknown[]> => {
  const member = await example.client(
    `member of ${room}`,
    { transport, authentication: login('secret') },
    0,
  )
  const guest = await example.client(`guest of ${room}`, { transport }, far)
  await member.joinLobby()
  await guest.joinLobby()
  await member.createRoom(room)
  await guest.joinRoom(room)

  member.raise(1, PhotonValue.string('ping'))
  guest.raise(2, PhotonValue.string('pong'))
  const traded = [await heard(guest), await heard(member)]

  await member.leaveRoom()
  await guest.leaveRoom()
  const seen = [member.userId, ...traded, member.place, guest.place]
  await member.disconnect()
  await guest.disconnect()

  return seen
}

/**
 * What a wrong password gets from the Name Server
 * @param example where the player logs in
 */
const refused = async (example: Showcase): Promise<unknown[]> => {
  const failure = await example
    .client('intruder', { authentication: login('wrong') })
    .then(
      (): null => null,
      (error: unknown): unknown => error,
    )

  return failure instanceof OperationFailure
    ? [failure.returnCode, failure.debugMessage]
    : [failure]
}

afterEach(async (): Promise<void> => {
  for (const opened of open.splice(0)) {
    await opened.close()
  }
})

describe('Photon examples', (): void => {
  test.each<[string, string, number, boolean]>([
    ['one process', 'index.ts', 1, false],
    ['cluster', 'cluster/index.ts', cores, false],
    ['shards', 'shards/index.ts', cores, true],
    ['gateway', 'gateway/index.ts', cores, false],
  ])(
    'the %s example takes players from login to a shared room and back on every transport',
    async (
      _: string,
      script: string,
      workers: number,
      apart: boolean,
    ): Promise<void> => {
      const example = await showcase({
        script,
        workers,
        apart,
        env: { LOGINS: 'pool' },
      })

      const seen: unknown[] = []
      for (const transport of ['udp', 'tcp', 'webSocket'] as const) {
        for (let room = 0; room < 3; room++) {
          const name = `${transport} room ${String(room)}`
          seen.push(await play(example, transport, name, (room + 1) % workers))
        }
      }

      expect<unknown[]>([
        seen.every(
          (visit: unknown): boolean =>
            String(visit).replace(/^member of \S+ room \d,/, '') ===
            'ping,pong,master,master',
        ),
        seen.length,
        await refused(example),
      ]).toEqual([
        true,
        9,
        [ErrorCode.CUSTOM_AUTHENTICATION_FAILED, 'Wrong password'],
      ])
    },
    60_000,
  )

  test('the cluster example drops its players on SIGHUP and takes new ones on fresh workers', async (): Promise<void> => {
    const example = await showcase({
      script: 'cluster/index.ts',
      workers: cores,
      apart: false,
    })
    const staying = await example.client('staying')
    await staying.createRoom('old room')
    const watchers = await Promise.all(
      Array.from<unknown, ReturnType<typeof example.watch>>(
        { length: cores },
        (_: unknown, worker: number): ReturnType<typeof example.watch> =>
          example.watch(worker),
      ),
    )

    example.reload()
    await staying.dropped()
    await Promise.all(
      watchers.map<Promise<void>>(
        (watcher: (typeof watchers)[number]): Promise<void> => watcher.closed,
      ),
    )
    await example.ready()

    expect<unknown[]>([
      await play(example, 'udp', 'udp room', cores - 1),
      await play(example, 'tcp', 'tcp room', cores - 1),
      await play(example, 'webSocket', 'webSocket room', cores - 1),
    ]).toEqual([
      ['member of udp room', 'ping', 'pong', 'master', 'master'],
      ['member of tcp room', 'ping', 'pong', 'master', 'master'],
      ['member of webSocket room', 'ping', 'pong', 'master', 'master'],
    ])
  }, 120_000)
})
