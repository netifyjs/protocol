import { afterEach, describe, expect, test } from 'bun:test'

import {
  AuthenticateRequest,
  AuthenticateResponse,
  Credentials,
  CustomAuthentication,
  CustomAuthenticationType,
  CustomEvent,
  ErrorCode,
  GameListEvent,
  GameListUpdateEvent,
  GameProperty,
  JoinEvent,
  LeaveEvent,
  PropertiesChangedEvent,
  ReceiverGroup,
  RoomOptions,
  ServerRole,
} from '../../../src/photon/balancing/index.ts'
import {
  PhotonHashtable,
  PhotonValue,
} from '../../../src/photon/binary/index.ts'
import type { PhotonClient } from '../../../src/photon/client/bot/index.ts'
import { ClientConnection } from '../../../src/photon/client/connection/index.ts'
import { ServerEndpoint } from '../../../src/photon/client/endpoint/index.ts'
import { OperationFailure } from '../../../src/photon/client/failure/index.ts'
import type { ClientOptions } from '../../../src/photon/client/options/index.ts'
import {
  type AuthenticationAttempt,
  AuthenticationResult,
} from '../../../src/photon/authentication/index.ts'
import { PhotonServer } from '../../../src/photon/server/host/index.ts'
import { Subprotocol } from '../../../src/photon/websocket/subprotocol/index.ts'
import { Campus } from '../../fixtures/campus/index.ts'
import { listed } from '../../fixtures/capital/index.ts'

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
 * Deployments the current test opened
 */
const open: Campus[] = []

/**
 * A deployment that closes with the test
 * @param extra what the test changes
 */
const campus = async (
  ...extra: Parameters<typeof Campus.open>
): Promise<Campus> => {
  const opened = await Campus.open(...extra)
  open.push(opened)

  return opened
}

/**
 * A table with one text entry
 * @param key name of the entry
 * @param value what it holds
 */
const table = (key: string, value: string): PhotonHashtable =>
  PhotonHashtable.of().set(PhotonValue.string(key), PhotonValue.string(value))

/**
 * What a custom event carries, as text
 * @param client who's waiting for it
 */
const heard = async (client: PhotonClient): Promise<string | null> =>
  (await client.next<CustomEvent>(CustomEvent)).data?.text() ?? null

afterEach(async (): Promise<void> => {
  for (const opened of open.splice(0)) {
    await opened.close()
  }
})

describe('PhotonServer', (): void => {
  test('takes clients from the Name Server to a room and back on every transport', async (): Promise<void> => {
    const deployment = await campus()
    const ports = deployment.server.ports
    const routes: readonly [string, Partial<ClientOptions>, string][] = [
      ['udp', { transport: 'udp' }, 'udp'],
      ['tcp', { transport: 'tcp' }, 'tcp'],
      ['web16', OLD, 'webSocket'],
      ['web18', { transport: 'webSocket' }, 'webSocket'],
      ['sealed', { transport: 'secureWebSocket' }, 'secureWebSocket'],
      ['json', TEXT, 'webSocket'],
      ['once', { transport: 'udp', once: true }, 'udp'],
    ]

    const seen: unknown[] = []
    for (const [userId, options, listener] of routes) {
      const key = listener as 'udp' | 'tcp' | 'webSocket' | 'secureWebSocket'
      const client = await deployment.client(userId, options)
      const master = [
        client.place,
        client.address?.endsWith(`:${String(ports.master?.[key])}`),
        client.userId,
        client.confidential,
        client.secure,
      ]

      await client.joinLobby()
      const entry = await client.createRoom(`room of ${userId}`)
      const game = [
        client.place,
        client.address?.endsWith(`:${String(ports.games[0]?.[key])}`),
        entry.actorNumber,
        client.confidential,
      ]

      client.raise(1, PhotonValue.string(userId), ReceiverGroup.ALL)
      const echo = await heard(client)

      await client.leaveRoom()
      await client.joinLobby()

      seen.push([master, game, echo, client.place])
    }

    expect<unknown[]>(seen).toEqual([
      [
        ['master', true, 'udp', true, false],
        ['game', true, 1, true],
        'udp',
        'master',
      ],
      [
        ['master', true, 'tcp', true, false],
        ['game', true, 1, true],
        'tcp',
        'master',
      ],
      [
        ['master', true, 'web16', true, false],
        ['game', true, 1, true],
        'web16',
        'master',
      ],
      [
        ['master', true, 'web18', true, false],
        ['game', true, 1, true],
        'web18',
        'master',
      ],
      [
        ['master', true, 'sealed', true, true],
        ['game', true, 1, true],
        'sealed',
        'master',
      ],
      [
        ['master', true, 'json', false, false],
        ['game', true, 1, false],
        'json',
        'master',
      ],
      [
        ['master', true, 'once', true, true],
        ['game', true, 1, true],
        'once',
        'master',
      ],
    ])
  })

  test('sends IPv6 clients to IPv6 addresses and bridged ones to host names', async (): Promise<void> => {
    const deployment = await campus({
      bind: '::',
      addressV6: '::1',
      hostname: '[::1]',
    })
    const ports = deployment.server.ports
    const game = ports.games[0]

    const seen: unknown[] = []
    for (const transport of [
      'udp',
      'tcp',
      'webSocket',
      'secureWebSocket',
    ] as const) {
      const wide: Partial<ClientOptions> = { hostname: '::1', transport }
      const host = await deployment.client(`host ${transport}`, wide)
      const guest = await deployment.client(`guest ${transport}`, wide)
      const master = host.address
      await host.createRoom(`room ${transport}`)
      await guest.joinRoom(`room ${transport}`)
      host.raise(1, PhotonValue.string('ping'))

      seen.push([master, guest.address, await heard(guest)])
    }

    const plain = await deployment.client('plain')
    const bridged = await ClientConnection.open(
      ServerEndpoint.of('127.0.0.1', deployment.name.tcp ?? 0),
      ServerRole.NAME,
      {
        hostname: '127.0.0.1',
        port: 0,
        transport: 'tcp',
        application: 'app',
        version: '1.0',
      },
      { protocol: Subprotocol.GP_BINARY_V18, application: 'app', ipv6: true },
    )
    await bridged.encrypt()
    const login = await bridged.ask<AuthenticateResponse>(
      AuthenticateRequest.full(Credentials.of('app', '1.0', 'eu', 'bridged')),
      AuthenticateResponse,
      true,
    )
    await bridged.quit()

    expect<unknown[]>([...seen, plain.address, login.grant?.address]).toEqual([
      [
        `[::1]:${String(ports.master?.udp)}`,
        `[::1]:${String(game?.udp)}`,
        'ping',
      ],
      [
        `[::1]:${String(ports.master?.tcp)}`,
        `[::1]:${String(game?.tcp)}`,
        'ping',
      ],
      [
        `ws://[::1]:${String(ports.master?.webSocket)}`,
        `ws://[::1]:${String(game?.webSocket)}`,
        'ping',
      ],
      [
        `wss://[::1]:${String(ports.master?.secureWebSocket)}`,
        `wss://[::1]:${String(game?.secureWebSocket)}`,
        'ping',
      ],
      `127.0.0.1:${String(ports.master?.tcp)}`,
      `[::1]:${String(ports.master?.tcp)}`,
    ])
  })

  test('matches two players into one room where they trade events and properties', async (): Promise<void> => {
    const deployment = await campus()
    const ann = await deployment.client('ann')
    const bob = await deployment.client('bob', { transport: 'udp' })

    const nothing = await bob
      .joinRandomRoom()
      .catch((cause: unknown): unknown => cause)
    await ann.createRoom('duel')
    const entry = await bob.joinRandomRoom()
    const arrival = await ann.next<JoinEvent>(JoinEvent)
    const second = await ann.next<JoinEvent>(JoinEvent)

    bob.raise(3, PhotonValue.string('from bob'))
    ann.raise(4, PhotonValue.string('from ann'))
    const events = [await heard(ann), await heard(bob)]

    await ann.setRoomProperties(table('map', 'dust'))
    const room = await bob.next<PropertiesChangedEvent>(PropertiesChangedEvent)
    await bob.setPlayerProperties(table('team', 'red'))
    const player = await ann.next<PropertiesChangedEvent>(
      PropertiesChangedEvent,
    )

    expect<unknown[]>([
      nothing instanceof OperationFailure ? nothing.returnCode : null,
      [
        bob.room,
        deployment.server.gameServers[0]?.rooms.size,
        entry.actorNumber,
      ],
      [arrival.actorNumber, second.actorNumber, second.actors],
      events,
      [
        room.targetActorNumber,
        room.properties.get(PhotonValue.string('map'))?.text(),
      ],
      [
        player.targetActorNumber,
        player.properties.get(PhotonValue.string('team'))?.text(),
      ],
    ]).toEqual([
      ErrorCode.NO_RANDOM_MATCH_FOUND,
      ['duel', 1, 2],
      [1, 2, [1, 2]],
      ['from bob', 'from ann'],
      [0, 'dust'],
      [2, 'red'],
    ])
  })

  test('lists a room in the lobby as it appears, fills and goes away', async (): Promise<void> => {
    const deployment = await campus()
    const watcher = await deployment.client('watcher')
    const ann = await deployment.client('ann')
    const bob = await deployment.client('bob')

    /**
     * Player count of the room in the next list update
     */
    const update = async (): Promise<unknown> => {
      const entry = listed(
        await watcher.next<GameListUpdateEvent>(GameListUpdateEvent),
        'arena',
      )

      return entry?.[GameProperty.REMOVED] === true
        ? 'removed'
        : entry?.[GameProperty.PLAYER_COUNT]
    }

    await watcher.joinLobby()
    const empty = await watcher.next<GameListEvent>(GameListEvent)

    await ann.createRoom('arena')
    const appeared = await update()
    await bob.joinRoom('arena')
    const filled = await update()
    await ann.leaveRoom()
    const thinned = await update()
    await bob.leaveRoom()
    const gone = await update()

    expect<unknown[]>([
      empty.games.size,
      appeared,
      filled,
      thinned,
      gone,
    ]).toEqual([0, 1, 2, 1, 'removed'])
  })

  test('gives a dropped player its seat back within the PlayerTtl', async (): Promise<void> => {
    const deployment = await campus()
    const ann = await deployment.client('ann')
    const bob = await deployment.client('bob')

    await ann.createRoom(
      'lodge',
      RoomOptions.flagged(PhotonHashtable.of(), 0, 60_000),
    )
    await bob.joinRoom('lodge')
    await bob.next<JoinEvent>(JoinEvent)

    await ann.drop()
    const left = await bob.next<LeaveEvent>(LeaveEvent)

    await ann.reconnect()
    const entry = await ann.rejoinRoom('lodge')
    const back = await bob.next<JoinEvent>(JoinEvent)

    bob.raise(9, PhotonValue.string('welcome back'))

    expect<unknown[]>([
      [left.actorNumber, left.isInactive],
      [entry.actorNumber, back.actorNumber],
      await heard(ann),
    ]).toEqual([[1, true], [1, 1], 'welcome back'])
  })

  test('spreads rooms over two Game Servers behind one Master', async (): Promise<void> => {
    let draws = 0
    const deployment = await campus({
      /**
       * A Master that takes turns between its Game Servers
       */
      master: {
        ports: Campus.FREE,
        /**
         * The low end of the range on every other draw
         */
        random: (): number => (draws++ % 2 === 0 ? 0 : 0.99),
      },
      /**
       * Two Game Servers on their own ports
       */
      games: [
        { id: 'north', ports: Campus.FREE },
        { id: 'south', ports: Campus.FREE },
      ],
    })
    const games = deployment.server.ports.games.map<string>(
      (ports: (typeof deployment.server.ports.games)[number]): string =>
        `127.0.0.1:${String(ports.tcp)}`,
    )

    const hosts: PhotonClient[] = []
    for (const userId of ['one', 'two', 'three', 'four']) {
      const host = await deployment.client(userId)
      await host.createRoom(`room ${userId}`)
      hosts.push(host)
    }

    const guest = await deployment.client('guest')
    await guest.joinRoom('room four')
    const arrival = await hosts[3]?.next<JoinEvent>(JoinEvent)
    const used = new Set<string | null>(
      hosts.map<string | null>(
        (host: PhotonClient): string | null => host.address,
      ),
    )

    expect<unknown[]>([
      [...used].sort(),
      guest.address === hosts[3]?.address,
      arrival?.actorNumber,
      deployment.server.gameServers.map<number>(
        (game: (typeof deployment.server.gameServers)[number]): number =>
          game.rooms.size,
      ),
    ]).toEqual([[...games].sort(), true, 1, [2, 2]])
  })

  test('puts a JSON client and binary clients in one room', async (): Promise<void> => {
    const deployment = await campus()
    const json = await deployment.client('json', TEXT)
    const modern = await deployment.client('modern', { transport: 'udp' })
    const classic = await deployment.client('classic', OLD)

    await json.createRoom('mixed')
    await modern.joinRoom('mixed')
    await classic.joinRoom('mixed')

    json.raise(1, PhotonValue.string('json speaking'))
    const first = [await heard(modern), await heard(classic)]
    modern.raise(2, PhotonValue.string('binary speaking'))
    const second = [await heard(json), await heard(classic)]

    expect<unknown[]>([first, second]).toEqual([
      ['json speaking', 'json speaking'],
      ['binary speaking', 'binary speaking'],
    ])
  })

  test('runs custom authentication once and lets the token open the other servers', async (): Promise<void> => {
    const attempts: string[] = []
    const deployment = await campus({
      /**
       * One provider that knows a password
       */
      authentication: {
        /**
         * Switches custom authentication on
         */
        enabled: true,
        /**
         * One provider for the custom type
         */
        providers: {
          [CustomAuthenticationType.CUSTOM]: {
            /**
             * Lets in whoever knows the password
             * @param attempt what the client sent
             */
            authenticate: (
              attempt: AuthenticationAttempt,
            ): Promise<AuthenticationResult> => {
              attempts.push(attempt.parameters ?? '')

              return Promise.resolve<AuthenticationResult>(
                attempt.parameters === 'password=right'
                  ? AuthenticationResult.ok({ userId: 'carol' })
                  : AuthenticationResult.failed('Wrong password', 2),
              )
            },
          },
        },
      },
    })

    /**
     * A login with a password
     * @param password what the client claims
     */
    const login = (password: string): Promise<PhotonClient> =>
      deployment.client('someone', {
        authentication: CustomAuthentication.of(
          CustomAuthenticationType.CUSTOM,
          `password=${password}`,
        ),
      })

    const refused = await login('wrong').catch(
      (cause: unknown): unknown => cause,
    )
    const carol = await login('right')
    const entry = await carol.createRoom('vault')

    expect<unknown[]>([
      refused instanceof OperationFailure ? refused.debugMessage : null,
      [carol.userId, carol.place, entry.actorNumber],
      attempts,
    ]).toEqual([
      'Wrong password',
      ['carol', 'game', 1],
      ['password=wrong', 'password=right'],
    ])
  })

  test('starts each role on its own and refuses a Game Server with no Master', async (): Promise<void> => {
    const config = await Campus.config()
    const name = await PhotonServer.role(config, 'name').bind()
    const master = await PhotonServer.role(config, 'master').bind()

    expect<unknown[]>([
      [name.ports.name !== null, name.ports.master, name.ports.games],
      [master.ports.name, master.ports.master !== null, master.master !== null],
      ((): unknown => {
        try {
          return PhotonServer.role(config, 'game')
        } catch (cause) {
          return cause instanceof Error ? cause.message : cause
        }
      })(),
    ]).toEqual([[true, null, []], [null, true, true], 'Master is missing'])

    await name.shutdown()
    await master.shutdown()
  })
})
